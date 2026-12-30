import { signal } from '@angular/core';
import { AudioSettingsService, AudioSettings } from './audio-settings.service';
import { AUTO_MARGIN_DB, AUTO_MAX_DB, AUTO_MIN_DB, PTT_SPEAKING_DB, VAD_PROCESSOR, VadParams, VadReport, loadVadWorklet } from './vad-worklet';

/** Giữ mic mở thêm sau khi hết nói, để không cắt đuôi chữ (VD15). */
const HANG_MS = 300;
/** Vòng đo dự phòng (khi không có AudioWorklet): 20 ms = 1 frame Opus. */
const TICK_MS = 20;
/** Vòng sáng avatar còn giữ thêm 250 ms sau khi hết nói (chống nhấp nháy). */
export const SPEAK_HOLD_MS = 250;

/**
 * InputModeController + mic (VOICE.md §5, VD15). Một track mic dùng chung cho mọi sender; nói hay không
 * chỉ là lật `track.enabled` (giống mute, VD7): tức thì, không đàm phán lại.
 *
 *   transmitting = !muted && !deafened && (pushToTalk ? keyHeld || đang trong release delay
 *                                                      : mức > ngưỡng || đang trong hang time)
 *
 * Mức/ngưỡng/hang time của Voice Activity được tính trong AudioWorklet (vad-worklet.ts) để không bị Chrome hạ
 * timer khi tab nằm nền; evaluate() vẫn là nơi DUY NHẤT ghi track.enabled và các signal. Không có AudioWorklet
 * thì lùi về vòng setInterval 20 ms + AnalyserNode.
 */
export class MicEngine {
  /** Mic đang được gửi đi thật sự (đèn trên nút mic, PTT). */
  readonly transmitting = signal(false);
  /** Đang nói thật (đang gửi VÀ có tiếng): để vẽ vòng sáng của chính mình. */
  readonly speaking = signal(false);
  /** Mức hiện tại, dBFS. */
  readonly levelDb = signal(-100);

  /** Track gửi đi (có thể enabled=false). Null = không có mic (từ chối quyền / không có thiết bị). */
  track: MediaStreamTrack | null = null;

  private stream: MediaStream | null = null;
  /**
   * Track NHÂN BẢN chỉ để đo mức. Vì sao: khi mic tắt ta đặt enabled=false trên track gửi đi, và một
   * AnalyserNode đọc chính track đó sẽ thấy toàn số 0 → Voice Activity không bao giờ biết bạn đã nói lại
   * để mở mic. Clone có cờ enabled riêng nên luôn nghe được.
   */
  private meterTrack: MediaStreamTrack | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  /** Worklet (đường chính). Nối tới `mute` (gain 0) → destination để Chrome chắc chắn kéo (pull) nó mỗi block. */
  private vad: AudioWorkletNode | null = null;
  private mute: GainNode | null = null;
  private meterInit = false;
  private disposed = false;
  /** Đường dự phòng. */
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Kết quả đo mới nhất (từ worklet hoặc vòng dự phòng); evaluate() chỉ đọc hai cờ này. */
  private vaGate = false;
  private speechFlag = false;
  private lastSettings: AudioSettings | null = null;
  private sentTx = false;

  private keyHeld = false;
  private releaseUntil = 0;
  private lastAbove = 0;
  private lastSpeech = 0;
  /** Mức ồn nền ước lượng (dBFS) để tính ngưỡng tự động. */
  private noiseFloor = -60;
  private off = false;
  private listening = false;

  /** Ngưỡng đang áp dụng (dBFS), UI có thể vẽ. */
  readonly thresholdDb = signal(-45);

  /** Hệ điều hành đang tắt tiếng mic (track `mute`, vd có cuộc gọi điện thoại): hiện "Mic tạm dừng". */
  readonly systemMuted = signal(false);
  private sendMuted = false;
  private meterMuted = false;
  private touchHeld = false;
  private releaseTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly onCtxState = () => this.evaluate();

  constructor(
    private readonly cfg: AudioSettingsService,
    private readonly ctx: AudioContext,
    /** ended: track chết, phải mở lại. muted/unmuted: hệ điều hành tắt/trả tiếng. */
    private readonly onTrouble: (what: 'ended' | 'muted' | 'unmuted') => void,
  ) {
    ctx.addEventListener('statechange', this.onCtxState);
  }

  /**
   * Mở mic theo cài đặt. Thiết bị đã lưu không còn cắm → OverconstrainedError → thử lại với mặc định.
   * Ném lỗi nếu bị từ chối: VoiceService bắt và vào kênh ở chế độ chỉ nghe.
   */
  async acquire(): Promise<{ fellBack: boolean }> {
    let fellBack = false;
    let stream: MediaStream;
    await this.cfg.prepareMic();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: this.cfg.micConstraints() });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'OverconstrainedError' && this.cfg.settings().inputDeviceId) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: this.cfg.micConstraints(false) });
        fellBack = true;
      } else {
        throw e;
      }
    }
    // Đã rời kênh trong lúc chờ: tắt ngay, không để đèn mic sáng.
    if (this.disposed) {
      stream.getTracks().forEach((t) => t.stop());
      throw new DOMException('mic engine disposed', 'AbortError');
    }
    this.attach(stream);
    return { fellBack };
  }

  /**
   * Thay mic (đổi thiết bị / AEC / NS / AGC / mic chết). Sau đó VoiceService replaceTrack track mới.
   * @param releaseFirst điện thoại: thường chỉ một luồng thu được tại một thời điểm → phải dừng cái cũ TRƯỚC.
   *   Máy tính: giữ cái cũ tới khi cái mới chạy, thiết bị mới lỗi thì vẫn còn mic nói tiếp.
   */
  async reacquire(releaseFirst: boolean): Promise<{ fellBack: boolean }> {
    if (releaseFirst) {
      this.release();
      return this.acquire();
    }
    const oldStream = this.stream;
    const oldMeter = this.meterTrack;
    const oldSource = this.source;
    const res = await this.acquire();
    oldSource?.disconnect();
    oldMeter?.stop();
    oldStream?.getTracks().forEach((t) => t.stop());
    return res;
  }

  private release(): void {
    this.source?.disconnect();
    this.meterTrack?.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.meterTrack = null;
    this.stream = null;
    this.track = null;
    this.vaGate = this.speechFlag = false;
    this.sendMuted = this.meterMuted = false;
    this.systemMuted.set(false);
    this.evaluate();
  }

  private attach(stream: MediaStream): void {
    const track = stream.getAudioTracks()[0];
    track.enabled = false; // chưa quyết định nói hay không → mặc định im, evaluate() mở sau
    this.stream = stream;
    this.track = track;
    const meter = track.clone();
    // clone() chép cả trạng thái enabled=false ở trên → track đo sẽ luôn im lặng và Voice Activity không bao giờ
    // mở mic (lỗi bắt được khi thử 2 tab). Track đo phải luôn bật, độc lập với track gửi đi.
    meter.enabled = true;
    this.meterTrack = meter;
    this.sendMuted = track.muted;
    this.meterMuted = meter.muted;
    this.systemMuted.set(this.sendMuted || this.meterMuted);
    // Hai track (gốc và bản đo) nhận sự kiện ĐỘC LẬP nhau nên phải nghe cả hai.
    this.watch(track, 'send');
    this.watch(meter, 'meter');
    this.source = this.ctx.createMediaStreamSource(new MediaStream([meter]));
    // KHÔNG nối ra loa: chỉ đo, không nghe lại mình.
    if (this.vad) this.source.connect(this.vad);
    else if (this.analyser) this.source.connect(this.analyser);
    else void this.initMeter(); // lần đầu: nạp worklet (bất đồng bộ), xong sẽ nối source hiện tại
    this.evaluate();
  }

  private watch(t: MediaStreamTrack, which: 'send' | 'meter'): void {
    const current = () => (which === 'send' ? this.track : this.meterTrack) === t;
    t.addEventListener('ended', () => {
      if (current()) this.onTrouble('ended'); // rút USB mic, hệ điều hành thu hồi: VoiceService mở lại
    });
    const muted = (m: boolean) => () => {
      if (!current()) return;
      if (which === 'send') this.sendMuted = m;
      else this.meterMuted = m;
      const was = this.systemMuted();
      this.systemMuted.set(this.sendMuted || this.meterMuted);
      this.evaluate();
      if (was !== this.systemMuted()) this.onTrouble(this.systemMuted() ? 'muted' : 'unmuted');
    };
    t.addEventListener('mute', muted(true));
    t.addEventListener('unmute', muted(false));
  }

  private async initMeter(): Promise<void> {
    if (this.meterInit) return;
    this.meterInit = true;
    try {
      await loadVadWorklet(this.ctx);
      if (this.disposed) return;
      const node = new AudioWorkletNode(this.ctx, VAD_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = (e: MessageEvent<VadReport>) => this.onReport(e.data);
      // Node không nối tới destination không được đảm bảo chạy; gain 0 nên không phát gì (không nghe lại mình).
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      node.connect(mute);
      mute.connect(this.ctx.destination);
      this.vad = node;
      this.mute = mute;
      this.lastSettings = null;
      this.source?.connect(node);
      this.pushParams();
    } catch (e) {
      if (this.disposed) return;
      console.warn('AudioWorklet không dùng được, lùi về vòng đo 20 ms', e);
      this.startFallback();
    }
  }

  private startFallback(): void {
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
    this.source?.connect(this.analyser);
    if (!this.timer) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /** Gửi tham số cho worklet khi cài đặt hoặc trạng thái phát đổi (gọi từ evaluate, nhẹ: so tham chiếu). */
  private pushParams(): void {
    if (!this.vad) return;
    const s = this.cfg.settings();
    const tx = this.transmitting();
    if (s === this.lastSettings && tx === this.sentTx) return;
    this.lastSettings = s;
    this.sentTx = tx;
    const params: VadParams = { thr: s.sensitivityDb, auto: s.autoSensitivity, ptt: s.pushToTalk, hang: HANG_MS, tx, speakHold: SPEAK_HOLD_MS };
    this.vad.port.postMessage(params);
  }

  private onReport(r: VadReport): void {
    this.vaGate = r.gate;
    this.speechFlag = r.speech;
    this.levelDb.set(r.db);
    if (this.thresholdDb() !== r.thr) this.thresholdDb.set(r.thr);
    // Tin worklet cũng là nhịp ~12 Hz để evaluate() thấy hết PTT release delay và đổi cài đặt (không cần timer).
    this.evaluate();
  }

  /** muted = tắt tay hoặc deafen (VoiceControlsService.micOff). */
  setOff(off: boolean): void {
    this.off = off;
    this.evaluate();
  }

  // ---------- Push to Talk ----------

  /**
   * Nút giữ-để-nói trên màn cảm ứng.
   * @param immediate đóng mic ngay, bỏ độ trễ nhả (trang ẩn, mất focus).
   */
  setTalk(held: boolean, immediate = false): void {
    if (held) {
      this.touchHeld = true;
      this.evaluate();
      return;
    }
    if (immediate) this.releaseUntil = 0;
    if (!this.touchHeld) {
      this.evaluate();
      return;
    }
    this.touchHeld = false;
    if (immediate) this.evaluate();
    else this.startReleaseDelay();
  }

  private startReleaseDelay(): void {
    const ms = this.cfg.settings().pttReleaseMs;
    this.releaseUntil = performance.now() + ms;
    // Không chỉ trông vào nhịp của bộ đo (nó đứng khi AudioContext bị ngắt): mic PHẢI đóng.
    clearTimeout(this.releaseTimer);
    this.releaseTimer = setTimeout(() => this.evaluate(), ms + 5);
    this.evaluate();
  }

  /** Bật lắng nghe phím PTT (gọi khi vào kênh). */
  listen(): void {
    if (this.listening) return;
    this.listening = true;
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    // Nhả phím khi cửa sổ KHÁC đang có focus thì keyup không bao giờ tới trang này → mic kẹt mở mãi.
    // Nên mất focus / ẩn tab = coi như đã nhả.
    window.addEventListener('blur', this.releaseKey);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private stopListening(): void {
    if (!this.listening) return;
    this.listening = false;
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.releaseKey);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private static typing(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || !el.tagName) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const s = this.cfg.settings();
    if (!s.pushToTalk || this.cfg.recordingKey() || e.code !== s.pttKey) return;
    if (MicEngine.typing(e.target)) return; // đang gõ chữ thì không phát (phím PTT có thể là một chữ cái)
    if (e.repeat) return;
    this.keyHeld = true;
    this.evaluate(); // ngay lập tức, không đợi vòng 20 ms: PTT phải trong 1 frame
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const s = this.cfg.settings();
    if (e.code !== s.pttKey || !this.keyHeld) return; // keyup luôn xử lý dù đang ở ô nhập, để không kẹt
    this.releaseKey();
  };

  private readonly releaseKey = (): void => {
    if (!this.keyHeld) return;
    this.keyHeld = false;
    this.startReleaseDelay();
  };

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'hidden') this.releaseKey();
  };

  // ---------- Quyết định nói / không ----------

  private tick(): void {
    if (!this.analyser || !this.buf) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / this.buf.length) || 1e-5);
    this.levelDb.set(db);
    const now = performance.now();
    const s = this.cfg.settings();

    // Ước lượng mức ồn nền: tụt nhanh xuống mức thấp hơn, nhích lên rất chậm; chỉ cập nhật khi KHÔNG đang
    // nói, kẻo giọng nói kéo nền lên rồi ngưỡng tự đẩy cao theo.
    if (!this.transmitting()) {
      this.noiseFloor = db < this.noiseFloor ? this.noiseFloor + (db - this.noiseFloor) * 0.2 : this.noiseFloor + (db - this.noiseFloor) * 0.003;
    }
    const threshold = s.autoSensitivity ? Math.min(AUTO_MAX_DB, Math.max(AUTO_MIN_DB, this.noiseFloor + AUTO_MARGIN_DB)) : s.sensitivityDb;
    this.thresholdDb.set(threshold);
    if (db > threshold) this.lastAbove = now;
    if (db > (s.pushToTalk ? PTT_SPEAKING_DB : threshold)) this.lastSpeech = now;
    this.vaGate = now - this.lastAbove < HANG_MS;
    this.speechFlag = now - this.lastSpeech < SPEAK_HOLD_MS;

    this.evaluate(now);
  }

  /** Tính transmitting và ghi vào track.enabled. Gọi từ vòng đo, khi bấm phím, khi đổi mute. */
  evaluate(now = performance.now()): void {
    const s = this.cfg.settings();
    // Bộ đo chết (AudioContext bị ngắt, track đo bị tắt tiếng): Voice Activity không được lẳng lặng đóng mic mãi.
    const meterDead = !!this.track && (this.ctx.state !== 'running' || this.meterMuted);
    const gate = s.pushToTalk ? this.keyHeld || this.touchHeld || now < this.releaseUntil : meterDead || this.vaGate;
    const open = !!this.track && !this.off && gate;
    if (this.track && this.track.enabled !== open) this.track.enabled = open;
    const tx = open && !this.sendMuted; // hệ điều hành đang tắt mic thì không có gì được gửi: đừng báo đang phát
    if (this.transmitting() !== tx) this.transmitting.set(tx);
    const sp = tx && this.speechFlag;
    if (this.speaking() !== sp) this.speaking.set(sp);
    this.pushParams();
  }

  /** Dừng hẳn: tắt mic (đèn mic của Chrome phải tắt) và gỡ bộ lắng nghe phím. */
  dispose(): void {
    this.stopListening();
    this.disposed = true;
    clearInterval(this.timer);
    this.timer = undefined;
    clearTimeout(this.releaseTimer);
    this.ctx.removeEventListener('statechange', this.onCtxState);
    this.touchHeld = false;
    this.systemMuted.set(false);
    if (this.vad) this.vad.port.onmessage = null;
    this.vad?.disconnect();
    this.mute?.disconnect();
    this.vad = null;
    this.mute = null;
    this.source?.disconnect();
    this.meterTrack?.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.track = null;
    this.stream = null;
    this.meterTrack = null;
    this.source = null;
    this.analyser = null;
    this.buf = null;
    this.vaGate = this.speechFlag = false;
    this.keyHeld = false;
    this.transmitting.set(false);
    this.speaking.set(false);
    this.levelDb.set(-100);
  }
}
