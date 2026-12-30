import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import {
  AudioSource,
  CodecChoice,
  ContentMode,
  FRAMERATES,
  RESOLUTIONS,
  QualityPreset,
  Resolution,
  detectAudioSource,
  displayMediaOptions,
  isOwnAudioRestricted,
  presetOf,
  supportedCodecChoices,
  videoConstraints,
} from '../../webrtc/capture';
import { ServerMessage, SignalCandidate, SignalDescription, SignalingService } from '../../webrtc/signaling.service';
import { ReceiverSample, ReceiverStats, SenderStats, readReceiverStats } from '../../webrtc/stats';
import { PeerLink, describeTrack, stopStream } from '../../webrtc/webrtc';
import { MAX_STREAM_WATCHERS, STREAM_PC_PREFIX, streamPc } from '../voice-protocol';
import { VoiceService } from '../voice.service';
import { AndroidScreen, NativeEvent } from './android-screen';
import { NativeOutgoingPeer } from './native-peer';
import { BrowserOutgoingPeer, OutgoingEvents, OutgoingPeer } from './outgoing-peer';
import { FULL_VIEW, SendLimits, SourceInfo, ViewRequest, isLimited, sendLimits } from './view-limits';
import { WATCH_QUALITY_KEY, WatchQuality, initialWatchQuality, isPhone, limitsOfQuality, networkInfo } from './watch-quality';

// Dùng CHUNG khoá lưu với trang /share: chọn 1440p60 ở đâu thì chỗ kia cũng nhớ.
const RES_KEY = 'shareResolution';
const FPS_KEY = 'shareFps';
const MODE_KEY = 'shareMode';
const CODEC_KEY = 'shareCodec';
const AUDIO_KEY = 'shareAudio';

/** "disconnected" quá chừng này mới ICE restart (nhiều khi tự hết sau vài giây). */
const DISCONNECT_GRACE_MS = 5_000;
const MAX_ICE_RESTARTS = 2;
/** Hết restart vẫn chưa nối lại → dựng peer mới (gen+1) tối đa chừng này lần liên tiếp. */
const MAX_REBUILDS = 2;
/** Người xem: chờ video quá chừng này mà chưa có hình → xin xem lại từ đầu. */
const WATCH_STUCK_MS = 30_000;
const MAX_WATCH_RETRIES = 2;
const STATS_MS = 1_000;
/** Giới hạn bộ đệm candidate đến sớm hơn offer (an toàn bộ nhớ). */
const MAX_EARLY_CANDIDATES = 64;
/** AD12: trang ẩn chừng này mới xin tạm ngừng hình (chuyển app chớp nhoáng thì thôi). */
const HIDDEN_PAUSE_MS = 3_000;
/** Người dùng ngồi ở hộp thoại hệ thống lâu hơn chừng này thì coi như bỏ. */
const CAPTURE_START_TIMEOUT_MS = 120_000;
const PHONE_QUALITY_KEY = 'phoneShareQuality';

/** AD17: cạnh ngắn × fps khi phát từ điện thoại. */
export const PHONE_QUALITIES = [
  { id: '720p30', shortSide: 720, fps: 30 },
  { id: '1080p30', shortSide: 1080, fps: 30 },
  { id: '1080p60', shortSide: 1080, fps: 60 },
] as const;
export type PhoneQuality = (typeof PHONE_QUALITIES)[number];
export type NativeState = 'idle' | 'starting' | 'live';

export type WatcherState = 'connecting' | 'connected' | 'reconnecting' | 'failed';
export type WatchState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

export interface WatcherInfo {
  name: string;
  state: WatcherState;
}

/** Một kết nối sendonly tới MỘT người xem (phía người phát). */
interface OutPeer {
  peer: OutgoingPeer;
  restarts: number;
  rebuilds: number;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Go Live (V4, VOICE.md §5): phát màn hình cho thành viên khác trong kênh và xem stream của họ.
 * Provide ở cấp Shell cạnh VoiceService, dùng chung SignalingService nhưng chỉ xử lý tin có data.pc = "stream:<người phát>".
 *
 * Tách hẳn khỏi kết nối voice (VD6): mỗi cặp (người phát, người xem) một RTCPeerConnection riêng, nên bắt đầu/dừng stream,
 * đổi codec hay rớt kết nối stream không bao giờ làm đứt tiếng nói.
 *
 *  - Người phát LUÔN là bên tạo offer (chủ track gửi offer, D8) và là bên chữa lỗi: ICE restart tối đa 2 lần rồi peer mới gen+1.
 *  - Người xem chỉ trả lời offer mới hơn, không bao giờ tự offer → không có glare.
 *  - Rời kênh (leave / bị thay thế tab / chuyển kênh) → dừng phát và dừng xem, tắt thanh "đang chia sẻ" của Chrome.
 */
@Injectable()
export class StreamService {
  private readonly signaling = inject(SignalingService);
  private readonly voice = inject(VoiceService);
  private readonly auth = inject(AuthService);
  private readonly i = inject(I18n);
  private readonly native = inject(AndroidScreen);

  // ===================== Phía người phát =====================

  /** App Android quay được màn hình: nút Go Live dùng đường native thay cho getDisplayMedia. */
  readonly nativeAvailable = this.native.available;
  readonly nativeState = signal<NativeState>('idle');
  /** Kích thước/fps thật app đang quay (đổi khi xoay máy). */
  readonly nativeInfo = signal<{ width: number; height: number; fps: number } | null>(null);
  readonly nativeError = signal('');
  readonly phoneQuality = signal<PhoneQuality>(PHONE_QUALITIES.find((q) => q.id === localStorage.getItem(PHONE_QUALITY_KEY)) ?? PHONE_QUALITIES[0]);
  /** Người xem đang tạm dừng hình (trang của họ ẩn). */
  readonly pausedWatchers = signal<ReadonlySet<string>>(new Set());
  /** Chất lượng mỗi người xem xin lần cuối. */
  private readonly views = new Map<string, ViewRequest>();
  private sourceKey = '';
  private captureTimer: ReturnType<typeof setTimeout> | undefined;

  /** Hộp thoại Go Live đang mở (mở bằng nút 🖥 trong VoiceConnectedPanel). */
  readonly dialogOpen = signal(false);
  /** Luồng chụp màn hình: vừa là preview (chưa live) vừa là nguồn phát (đã live). */
  readonly capture = signal<MediaStream | null>(null);
  readonly live = signal(false);
  readonly trackInfo = signal<string[]>([]);
  readonly captureError = signal('');
  readonly watcherInfo = signal<WatcherInfo[]>([]);
  readonly watcherNames = computed(() => this.watcherInfo().map((w) => w.name));
  /** Số liệu getStats() phía gửi theo từng người xem. */
  readonly outStats = signal<Record<string, SenderStats>>({});

  readonly resolution = signal<Resolution>(RESOLUTIONS.find((r) => r.id === localStorage.getItem(RES_KEY)) ?? RESOLUTIONS[0]);
  readonly fps = signal<number>(FRAMERATES.find((f) => String(f) === localStorage.getItem(FPS_KEY)) ?? 60);
  readonly preset = computed(() => presetOf(this.resolution(), this.fps()));
  readonly mode = signal<ContentMode>(localStorage.getItem(MODE_KEY) === 'motion' ? 'motion' : 'detail');
  readonly codecChoices = supportedCodecChoices();
  readonly codec = signal<CodecChoice>(
    this.codecChoices.includes(localStorage.getItem(CODEC_KEY) as CodecChoice) ? (localStorage.getItem(CODEC_KEY) as CodecChoice) : 'auto',
  );
  readonly hasAudio = computed(() => (this.capture()?.getAudioTracks().length ?? 0) > 0);
  /** Loại thứ đang chụp: browser / window / monitor. Đọc lại mỗi giây vì có thể đổi giữa chừng (surfaceSwitching). */
  readonly surface = signal<string | undefined>(undefined);
  readonly audioSource = computed<AudioSource>(() =>
    detectAudioSource(this.hasAudio(), this.surface(), this.capture()?.getAudioTracks()[0]?.label ?? ''),
  );
  /** Chrome báo restrictOwnAudio đang thật sự hoạt động trên track âm thanh đang chụp (giọng kênh voice đã bị loại). */
  readonly ownAudioRestricted = computed(() => isOwnAudioRestricted(this.capture()?.getAudioTracks()[0]));
  /** Gửi âm thanh hay không. Tắt bằng track.enabled = false: người xem nhận im lặng ngay, không cần kết nối lại. */
  readonly sendAudio = signal(localStorage.getItem(AUDIO_KEY) !== 'off');

  // ===================== Phía người xem =====================

  /** Người phát mà mình đang xem (chỉ một cái một lúc). */
  readonly watching = signal<string | null>(null);
  readonly watchState = signal<WatchState>('idle');
  readonly remote = signal<MediaStream | null>(null);
  readonly inStats = signal<ReceiverStats | null>(null);
  /**
   * Người phát mà server báo STREAM_FULL, kèm số người xem lúc đó. Nút "Xem" chỉ khoá khi số người xem
   * vẫn đúng bằng số đó (đổi = có người rời, thử lại được) → không kẹt vĩnh viễn nếu danh sách đã cũ.
   */
  private readonly fullFlags = signal<Record<string, number>>({});
  /** AD11: chất lượng mình xin khi xem. */
  readonly watchQuality = signal<WatchQuality>(initialWatchQuality());
  private viewPaused = false;
  private hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  private streamerWasConnected = true;

  private readonly out = new Map<string, OutPeer>();
  private readonly lastGen = new Map<string, number>();
  private inLink: PeerLink | null = null;
  private inSample: ReceiverSample | undefined;
  private readonly early = new Map<number, RTCIceCandidateInit[]>();
  private watchTimer: ReturnType<typeof setTimeout> | undefined;
  private watchRetries = 0;
  private activeChannel: string | null = null;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => this.onMessage(m));

    // Mất signaling rồi nối lại: server có thể đã quên stream của mình → báo lại (voice-stream-start idempotent).
    // Người xem cũng luôn xin lại, kể cả khi video đang chạy tốt: server vừa restart đã quên lượt xem, mà không nhớ thì
    // "ngừng xem" và chất lượng (ẩn trang, Data saver) không tới được người phát. Server còn nhớ thì lời xin bị bỏ qua.
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(({ reconnect }) => {
      if (!reconnect || !this.voice.channelId()) return;
      if (this.live()) this.signaling.send({ type: 'voice-stream-start' });
      const w = this.watching();
      if (!w) return;
      this.sendWatch(w);
      // Lời xin trùng không mang view tới người phát: nhắc lại riêng (tin đổi trong lúc mất mạng đã rơi mất).
      if (this.watchState() === 'connected') this.sendView();
    });

    this.native.events$.pipe(takeUntilDestroyed()).subscribe((e) => this.onNative(e));

    // Rời kênh / chuyển kênh / bị thay tab: dọn mọi thứ. KHÔNG gửi voice-stream-stop (server đã tự kết thúc stream khi mình rời).
    effect(() => {
      const ch = this.voice.channelId();
      untracked(() => {
        if (ch === this.activeChannel) return;
        this.activeChannel = ch;
        this.teardown(false);
      });
    });

    // Người mình đang xem không còn live trong danh sách server → quay về lưới (phòng khi lỡ voice-stream-ended).
    effect(() => {
      const target = this.watching();
      const ch = this.voice.currentChannel();
      if (!target || !ch) return;
      const m = ch.members.find((x) => x.username === target);
      if (!m || m.live === false) return untracked(() => this.endWatch());
      // Server không lưu view: người phát rớt signaling thì lỡ tin của mình (vd: "xem tiếp") → gửi lại khi họ về.
      if (m.connected && !this.streamerWasConnected) untracked(() => this.sendView());
      this.streamerWasConnected = m.connected;
    });

    document.addEventListener('visibilitychange', this.onVisibility);
    document.addEventListener('leavepictureinpicture', this.onVisibility, true);
    const net = networkInfo();
    const onNetwork = () => this.sendView();
    net?.addEventListener('change', onNetwork);
    // Tải lại / rời trang: dừng quay ngay (app cũng tự dừng khi trang tải lại).
    const onPageHide = () => this.stopNative();
    window.addEventListener('pagehide', onPageHide);

    const timer = setInterval(() => {
      // Cửa sổ đang chụp đổi cỡ thì không có sự kiện nào: tính lại scaleDownBy (kể cả khi tab ẩn).
      if (this.out.size) this.refreshSource();
      // Phần còn lại chỉ vẽ UI: bỏ qua khi tab ẩn, hoặc khi không phát/không xem/không chụp gì (ngoài kênh).
      if (document.hidden || (!this.capture() && !this.out.size && !this.inLink && !this.inStats())) return;
      this.refreshSurface();
      void this.pollStats();
    }, STATS_MS);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.hiddenTimer);
      document.removeEventListener('visibilitychange', this.onVisibility);
      document.removeEventListener('leavepictureinpicture', this.onVisibility, true);
      net?.removeEventListener('change', onNetwork);
      window.removeEventListener('pagehide', onPageHide);
      this.teardown(false);
    });
  }

  // ------------------------------------------------------------------ chụp + Go Live

  /** Mở hộp thoại và mở luôn bộ chọn màn hình của Chrome (getDisplayMedia cần đang trong cú bấm của người dùng). */
  openDialog(): void {
    if (this.live() || !this.voice.channelId()) return;
    this.dialogOpen.set(true);
    this.nativeError.set('');
    // Điện thoại: chọn chất lượng và đọc cảnh báo trước, hộp thoại hệ thống chỉ hiện khi bấm Bắt đầu.
    if (!this.nativeAvailable()) void this.pickScreen();
  }

  /** Bước 1: chọn màn hình/cửa sổ/tab + preview, CHƯA gửi cho ai. Gọi lại để chọn nguồn khác. */
  async pickScreen(): Promise<void> {
    this.captureError.set('');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions(this.preset(), { restrictOwnAudio: true }));
      const video = stream.getVideoTracks()[0];
      // Bấm "Dừng chia sẻ" trên thanh của Chrome → dừng hẳn (đang live thì báo server).
      video?.addEventListener('ended', () => this.onCaptureEnded(stream));
      if (video) video.contentHint = this.mode();
      // Chọn nguồn khác khi đang preview: thả luồng cũ (nếu đang live thì không cho đổi, xem stopWhileLive).
      if (!this.live()) stopStream(this.capture());
      else {
        stopStream(stream);
        return;
      }
      if (!this.dialogOpen()) {
        // Hộp thoại đã đóng trong lúc đang chọn → bỏ luôn, đừng để thanh chia sẻ của Chrome mồ côi.
        stopStream(stream);
        return;
      }
      this.capture.set(stream);
      this.refreshSurface();
      this.trackInfo.set(stream.getTracks().map(describeTrack));
      // Mặc định thông minh (echo): âm thanh TOÀN HỆ THỐNG khi đang ở trong kênh voice chứa cả giọng các thành viên khác
      // → người xem nghe vọng. Mặc định tắt gửi; người phát vẫn bật lại được. Không ghi đè lựa chọn đã lưu.
      // Ngoại lệ: Chrome xác nhận restrictOwnAudio đang hoạt động (giọng kênh đã bị loại) → âm thanh hệ thống an toàn, bật gửi
      // cho lần chụp này (chỉ signal, KHÔNG ghi localStorage nên không đổi lựa chọn đã lưu).
      if (this.audioSource() === 'system') this.sendAudio.set(this.ownAudioRestricted());
      else this.sendAudio.set(localStorage.getItem(AUDIO_KEY) !== 'off');
      this.applyAudioEnabled();
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotAllowedError') {
        // Bấm Huỷ ở bộ chọn: nếu chưa có preview thì đóng luôn hộp thoại cho gọn.
        if (!this.capture()) this.dialogOpen.set(false);
        return;
      }
      this.captureError.set(e instanceof Error ? e.message : String(e));
    }
  }

  /** Huỷ khi chưa live: tắt capture, đóng hộp thoại. */
  cancelCapture(): void {
    this.dialogOpen.set(false);
    if (this.live()) return;
    this.stopNative();
    stopStream(this.capture());
    this.capture.set(null);
    this.trackInfo.set([]);
    this.surface.set(undefined);
  }

  /** Bước 2: bắt đầu phát. Người xem sẽ tự tới qua voice-stream-watcher-joined (xem opt-in). */
  goLive(): void {
    if (!this.capture() || this.live() || !this.voice.channelId()) return;
    this.live.set(true);
    this.dialogOpen.set(false);
    this.applyAudioEnabled();
    this.signaling.send({ type: 'voice-stream-start' });
  }

  // ------------------------------------------------------------------ Go Live từ điện thoại (native)

  /** Nút Bắt đầu: app hiện hộp thoại quay màn hình của hệ thống; trả lời bằng capture-started / capture-stopped. */
  startNative(): void {
    if (!this.nativeAvailable() || this.live() || this.nativeState() !== 'idle' || !this.voice.channelId()) return;
    this.nativeError.set('');
    this.nativeState.set('starting');
    const q = this.phoneQuality();
    this.native.send({ type: 'capture-start', shortSide: q.shortSide, fps: q.fps, mode: this.mode() });
    this.captureTimer = setTimeout(() => {
      this.stopNative();
      this.nativeError.set(this.i.t('stream.phone.error'));
    }, CAPTURE_START_TIMEOUT_MS);
  }

  choosePhoneQuality(q: PhoneQuality): void {
    this.phoneQuality.set(q);
    localStorage.setItem(PHONE_QUALITY_KEY, q.id);
    this.applyPhoneQuality();
  }

  private applyPhoneQuality(): void {
    if (this.nativeState() !== 'live') return;
    const q = this.phoneQuality();
    this.native.send({ type: 'capture-quality', shortSide: q.shortSide, fps: q.fps, mode: this.mode() });
    this.nativeInfo.update((n) => n && { ...n, fps: q.fps });
    this.applyAllLimits();
  }

  /** Huỷ lúc đang chờ, hoặc dừng quay: luôn an toàn khi gọi lại. */
  private stopNative(): void {
    clearTimeout(this.captureTimer);
    if (this.nativeState() === 'idle') return;
    this.nativeState.set('idle');
    this.nativeInfo.set(null);
    this.native.send({ type: 'capture-stop' });
  }

  private onNative(e: NativeEvent): void {
    switch (e.type) {
      case 'capture-started': {
        const state = this.nativeState();
        // Đã huỷ / đã rời kênh trong lúc hộp thoại mở: tắt ngay, không để quay mà trang không biết.
        if (state === 'idle') return this.native.send({ type: 'capture-stop' });
        clearTimeout(this.captureTimer);
        this.nativeInfo.set({ width: e.width, height: e.height, fps: e.fps });
        if (state === 'live') return this.applyAllLimits();
        this.nativeState.set('live');
        this.live.set(true);
        this.dialogOpen.set(false);
        this.signaling.send({ type: 'voice-stream-start' });
        break;
      }
      case 'capture-size':
        this.nativeInfo.update((n) => n && { ...n, width: e.width, height: e.height });
        this.applyAllLimits();
        break;
      case 'capture-stopped': {
        const state = this.nativeState();
        if (state === 'idle') return;
        clearTimeout(this.captureTimer);
        this.nativeState.set('idle'); // app đã dừng: không gửi capture-stop ngược lại
        this.nativeInfo.set(null);
        if (state === 'starting') {
          if (e.reason === 'user') this.dialogOpen.set(false);
          else this.nativeError.set(this.i.t(e.reason === 'denied' ? 'stream.phone.denied' : 'stream.phone.error'));
          return;
        }
        this.stop(true);
        if (e.reason !== 'user') this.voice.notice.set({ kind: 'warn', text: this.i.t('stream.phone.stopped') });
        break;
      }
    }
  }

  // ------------------------------------------------------------------ giới hạn theo người xem (AD10)

  private activePreset(): QualityPreset {
    const n = this.nativeInfo();
    return n ? presetOf({ id: 'phone', width: n.width, height: n.height }, n.fps) : this.preset();
  }

  /** Kích thước THẬT đang chụp (không phải preset: màn hình nhỏ hơn preset thì giữ nguyên). */
  private sourceInfo(): SourceInfo {
    const p = this.activePreset();
    const s = this.capture()?.getVideoTracks()[0]?.getSettings();
    return { width: s?.width || p.width, height: s?.height || p.height, fps: p.fps, maxBitrate: p.maxBitrate };
  }

  private limitsFor(watcher: string): SendLimits {
    return sendLimits(this.sourceInfo(), this.views.get(watcher) ?? FULL_VIEW);
  }

  private applyLimits(watcher: string): void {
    const e = this.out.get(watcher);
    if (!e) return;
    e.peer.setLimits(this.limitsFor(watcher), this.activePreset(), this.mode()).catch((err) => console.warn('đặt giới hạn stream lỗi', err));
  }

  private applyAllLimits(): void {
    for (const w of this.out.keys()) this.applyLimits(w);
  }

  private refreshSource(): void {
    const s = this.sourceInfo();
    const key = `${s.width}x${s.height}@${s.fps}`;
    if (key === this.sourceKey) return;
    this.sourceKey = key;
    this.applyAllLimits();
  }

  private setView(watcher: string, view: ViewRequest): void {
    this.views.set(watcher, view);
    this.publishPaused();
  }

  private forgetView(watcher: string): void {
    this.views.delete(watcher);
    this.publishPaused();
  }

  private publishPaused(): void {
    this.pausedWatchers.set(new Set([...this.views].filter(([, v]) => v.paused).map(([w]) => w)));
  }

  /** Dừng phát: tắt capture (thanh của Chrome biến mất), đóng mọi peer, báo server. */
  stop(notify = true): void {
    const wasLive = this.live();
    for (const w of [...this.out.keys()]) this.closeOut(w);
    this.lastGen.clear();
    this.views.clear();
    this.publishPaused();
    this.stopNative();
    stopStream(this.capture());
    this.capture.set(null);
    this.trackInfo.set([]);
    this.surface.set(undefined);
    this.watcherInfo.set([]);
    this.outStats.set({});
    this.live.set(false);
    this.dialogOpen.set(false);
    if (wasLive && notify) this.signaling.send({ type: 'voice-stream-stop' });
  }

  private onCaptureEnded(stream: MediaStream): void {
    if (this.capture() !== stream) return; // luồng cũ đã bị thay
    if (this.live()) this.stop(true);
    else this.cancelCapture();
  }

  toggleAudio(): void {
    this.sendAudio.update((on) => !on);
    localStorage.setItem(AUDIO_KEY, this.sendAudio() ? 'on' : 'off');
    this.applyAudioEnabled();
  }

  private applyAudioEnabled(): void {
    for (const t of this.capture()?.getAudioTracks() ?? []) t.enabled = this.sendAudio();
  }

  private refreshSurface(): void {
    const surface = this.capture()?.getVideoTracks()[0]?.getSettings().displaySurface;
    if (surface !== this.surface()) {
      this.surface.set(surface);
      const c = this.capture();
      if (c) this.trackInfo.set(c.getTracks().map(describeTrack));
    }
  }

  // ------------------------------------------------------------------ chất lượng (y như share.ts)

  async chooseResolution(r: Resolution): Promise<void> {
    this.resolution.set(r);
    localStorage.setItem(RES_KEY, r.id);
    await this.applyQuality();
  }

  async chooseFps(fps: number): Promise<void> {
    this.fps.set(fps);
    localStorage.setItem(FPS_KEY, String(fps));
    await this.applyQuality();
  }

  async chooseMode(mode: ContentMode): Promise<void> {
    this.mode.set(mode);
    localStorage.setItem(MODE_KEY, mode);
    this.applyPhoneQuality();
    await this.applyQuality();
  }

  /**
   * Đổi chất lượng KHI ĐANG PHÁT, không renegotiate: applyConstraints ở nguồn + contentHint + setParameters
   * trên sender của TỪNG người xem. Chỉ đổi codec mới phải đàm phán lại (chooseCodec).
   */
  private async applyQuality(): Promise<void> {
    const video = this.capture()?.getVideoTracks()[0];
    if (!video) return;
    this.captureError.set('');
    try {
      video.contentHint = this.mode();
      await video.applyConstraints(videoConstraints(this.preset()));
      this.trackInfo.set(this.capture()!.getTracks().map(describeTrack));
      this.applyAllLimits();
    } catch (e) {
      this.captureError.set(this.i.t('share.qualityError', { e: e instanceof Error ? e.message : String(e) }));
    }
  }

  /** Codec do hai bên thoả thuận trong SDP → đổi codec = offer lại cho từng người xem (khựng ~1 s, không chỉnh SDP tay). */
  async chooseCodec(codec: CodecChoice): Promise<void> {
    if (codec === this.codec()) return;
    this.codec.set(codec);
    localStorage.setItem(CODEC_KEY, codec);
    if (!this.live()) return;
    for (const w of [...this.out.keys()]) await this.offerTo(w);
  }

  // ------------------------------------------------------------------ người phát: peer sendonly cho từng người xem

  private async offerTo(watcher: string, rebuilds = 0): Promise<void> {
    const stream = this.capture();
    const me = this.auth.user();
    const phone = this.nativeState() === 'live';
    if ((!stream && !phone) || !this.live() || !me) return;
    // Luôn đóng peer cũ TRƯỚC khi tạo mới: không bao giờ để hai peer cho cùng một người xem.
    this.closeOut(watcher, false);
    const gen = (this.lastGen.get(watcher) ?? 0) + 1;
    this.lastGen.set(watcher, gen);
    const pc = streamPc(me);
    let entry: OutPeer | undefined;
    const current = () => !!entry && this.out.get(watcher) === entry;
    const events: OutgoingEvents = {
      // Trickle ICE; bỏ candidate của peer đã bị thay.
      candidate: (c) => {
        if (current()) this.signaling.send({ type: 'ice-candidate', to: watcher, data: { ...c, gen, pc } });
      },
      stateChange: () => {
        if (current()) void this.onOutState(watcher, entry!);
      },
      failed: () => {
        if (current()) void this.rebuild(watcher, entry!);
      },
    };
    const view = this.views.get(watcher) ?? FULL_VIEW;
    // AD13: điện thoại giải mã H.264 bằng phần cứng.
    const codec: CodecChoice = view.mobile && this.codec() === 'auto' && this.codecChoices.includes('H264') ? 'H264' : this.codec();
    const limits = this.limitsFor(watcher);
    const peer: OutgoingPeer = phone
      ? new NativeOutgoingPeer(this.native, watcher, gen, this.voice.iceServers, view.mobile ? 'H264' : 'auto', limits, events)
      : new BrowserOutgoingPeer(this.voice.iceServers, gen, stream!, codec, isLimited(view) || view.paused ? limits : null, events);
    entry = { peer, restarts: 0, rebuilds };
    this.out.set(watcher, entry);
    this.setWatcherState(watcher, 'connecting');
    await this.sendOffer(watcher, entry, false);
  }

  private async sendOffer(watcher: string, entry: OutPeer, iceRestart: boolean): Promise<void> {
    try {
      const sdp = await entry.peer.offer(iceRestart);
      const me = this.auth.user();
      if (this.out.get(watcher) !== entry || !me) return; // trong lúc chờ đã bị đóng/thay
      const data = { type: 'offer', sdp, gen: entry.peer.gen, pc: streamPc(me), ...(iceRestart ? { iceRestart: true } : {}) };
      this.signaling.send({ type: 'offer', to: watcher, data });
    } catch (e) {
      if (this.out.get(watcher) !== entry) return;
      console.warn('offer stream lỗi', e);
      // ICE restart lỗi thì vòng heal tự thử lại; offer đầu lỗi thì dựng peer khác.
      if (!iceRestart) await this.rebuild(watcher, entry);
    }
  }

  /** Peer mới gen+1 (có giới hạn số lần liên tiếp); hết lượt thì báo lỗi. */
  private async rebuild(watcher: string, entry: OutPeer): Promise<void> {
    if (this.out.get(watcher) !== entry) return;
    if (entry.rebuilds >= MAX_REBUILDS) {
      this.closeOut(watcher, false);
      this.setWatcherState(watcher, 'failed');
      return;
    }
    await this.offerTo(watcher, entry.rebuilds + 1);
  }

  /**
   *   connected ──chập──▶ disconnected ──(5 s chưa tự hồi)──▶ ICE restart (≤ 2 lần)
   *                              └────────▶ failed ───────────────┘
   *   Hết lượt restart → peer mới gen+1 (≤ 2 lần liên tiếp) → bỏ cuộc (người xem bấm xem lại là có peer mới).
   */
  private async onOutState(watcher: string, entry: OutPeer): Promise<void> {
    if (this.out.get(watcher) !== entry) return;
    clearTimeout(entry.disconnectTimer);
    const state = entry.peer.connectionState;
    if (state === 'connected') {
      entry.restarts = 0;
      entry.rebuilds = 0;
      this.setWatcherState(watcher, 'connected');
    } else if (state === 'disconnected') {
      this.setWatcherState(watcher, 'reconnecting');
      entry.disconnectTimer = setTimeout(() => void this.heal(watcher, entry), DISCONNECT_GRACE_MS);
    } else if (state === 'failed') {
      this.setWatcherState(watcher, 'reconnecting');
      await this.heal(watcher, entry);
    }
  }

  private async heal(watcher: string, entry: OutPeer): Promise<void> {
    if (this.out.get(watcher) !== entry || entry.peer.connectionState === 'connected') return;
    if (entry.restarts < MAX_ICE_RESTARTS) {
      if (entry.peer.signalingState === 'stable') {
        entry.restarts++;
        await this.sendOffer(watcher, entry, true);
        if (this.out.get(watcher) !== entry) return;
      }
      // Chưa nối lại thì thử tiếp sau một nhịp (cuối cùng hết lượt → dựng lại).
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = setTimeout(() => void this.heal(watcher, entry), DISCONNECT_GRACE_MS);
      return;
    }
    await this.rebuild(watcher, entry);
  }

  private closeOut(watcher: string, forget = true): void {
    const e = this.out.get(watcher);
    if (!e) return;
    clearTimeout(e.disconnectTimer);
    e.peer.close();
    this.out.delete(watcher);
    if (forget) {
      this.watcherInfo.update((l) => l.filter((w) => w.name !== watcher));
      this.outStats.update((s) => {
        const { [watcher]: _gone, ...rest } = s;
        return rest;
      });
    }
  }

  private setWatcherState(name: string, state: WatcherState): void {
    this.watcherInfo.update((l) => (l.some((w) => w.name === name) ? l.map((w) => (w.name === name ? { name, state } : w)) : [...l, { name, state }]));
  }

  // ------------------------------------------------------------------ người xem

  /** Bấm "Xem stream". Xem stream khác = đóng cái hiện tại (server cũng tự bỏ lượt xem cũ). */
  watch(streamer: string): void {
    if (!this.voice.channelId() || this.watching() === streamer) return;
    this.closeIn();
    this.remote.set(null);
    this.watching.set(streamer);
    this.watchState.set('connecting');
    this.watchRetries = 0;
    this.streamerWasConnected = true;
    this.sendWatch(streamer);
    this.armWatchTimer();
  }

  setWatchQuality(q: WatchQuality): void {
    this.watchQuality.set(q);
    localStorage.setItem(WATCH_QUALITY_KEY, q);
    this.sendView();
  }

  private viewRequest(): ViewRequest {
    const limits = limitsOfQuality(this.watchQuality(), networkInfo()?.type === 'cellular');
    return { ...limits, paused: this.viewPaused, mobile: isPhone() };
  }

  private sendWatch(streamer: string): void {
    this.signaling.send({ type: 'voice-stream-watch', streamer, view: this.viewRequest() });
  }

  private sendView(): void {
    const streamer = this.watching();
    if (streamer) this.signaling.send({ type: 'voice-stream-view', streamer, view: this.viewRequest() });
  }

  /** AD12: trang ẩn (không trong PiP) 3 s → xin ngừng hình; hiện lại → xin ngay. Tiếng không bị đụng tới. */
  private readonly onVisibility = (): void => {
    clearTimeout(this.hiddenTimer);
    if (!document.hidden) return this.setViewPaused(false);
    this.hiddenTimer = setTimeout(() => {
      if (document.hidden && !document.pictureInPictureElement) this.setViewPaused(true);
    }, HIDDEN_PAUSE_MS);
  };

  private setViewPaused(paused: boolean): void {
    if (this.viewPaused === paused) return;
    this.viewPaused = paused;
    this.sendView();
  }

  /** Bấm "Ngừng xem": quay về lưới. */
  unwatch(): void {
    const s = this.watching();
    if (!s) return;
    this.signaling.send({ type: 'voice-stream-unwatch', streamer: s });
    this.endWatch();
  }

  /** Dọn phía xem, KHÔNG gửi gì cho server (dùng khi server đã báo hoặc đã tự dọn). */
  private endWatch(): void {
    clearTimeout(this.watchTimer);
    this.closeIn();
    this.early.clear();
    this.remote.set(null);
    this.watching.set(null);
    this.watchState.set('idle');
    this.inStats.set(null);
  }

  /** Chờ video quá lâu (streamer hết cách chữa, mạng rớt) → xin xem lại từ đầu vài lần, rồi báo và về lưới. */
  private armWatchTimer(): void {
    clearTimeout(this.watchTimer);
    this.watchTimer = setTimeout(() => {
      const s = this.watching();
      if (!s || this.watchState() === 'connected') return;
      if (this.watchRetries < MAX_WATCH_RETRIES) {
        this.watchRetries++;
        this.closeIn();
        this.signaling.send({ type: 'voice-stream-unwatch', streamer: s });
        this.sendWatch(s);
        this.armWatchTimer();
      } else {
        this.voice.notice.set({ kind: 'warn', text: this.i.t('stream.err.lost', { name: this.voice.nameOf(s) }) });
        this.unwatch();
      }
    }, WATCH_STUCK_MS);
  }

  private closeIn(): void {
    this.inLink?.close();
    this.inLink = null;
    this.inSample = undefined;
  }

  private async onOffer(from: string, d: SignalDescription): Promise<void> {
    if (this.watching() !== from) return; // không (còn) xem người này
    const cur = this.inLink;
    if (cur) {
      if (d.gen === cur.gen && d.iceRestart) {
        // ICE restart của người phát: cùng gen, trả lời trên peer hiện có.
        await this.answerOn(from, cur, d);
        return;
      }
      if (d.gen <= cur.gen) return; // offer cũ hoặc lặp
    }
    // Chưa có peer, hoặc gen MỚI hơn: bỏ cái cũ, trả lời trên peer mới (người xem không bao giờ tự offer).
    this.closeIn();
    const link = new PeerLink(this.voice.iceServers, d.gen);
    this.inLink = link;
    const pc = streamPc(from);
    link.pc.addEventListener('icecandidate', (e) => {
      if (e.candidate && this.inLink === link) {
        this.signaling.send({ type: 'ice-candidate', to: from, data: { ...e.candidate.toJSON(), gen: link.gen, pc } });
      }
    });
    link.pc.addEventListener('track', (e) => {
      if (this.inLink === link) this.remote.set(e.streams[0] ?? new MediaStream([e.track]));
    });
    link.pc.addEventListener('connectionstatechange', () => this.onInState(link));
    await this.answerOn(from, link, d);
    if (this.inLink === link) this.sendView(); // server không lưu view: nhắc lại cho mỗi kết nối mới
    // Candidate của người phát có thể tới TRƯỚC offer: đã giữ lại theo gen, áp dụng bây giờ.
    for (const [g, list] of [...this.early]) {
      if (g === link.gen) for (const c of list) await link.addIceCandidate(c).catch((err) => console.warn('addIceCandidate', err));
      if (g <= link.gen) this.early.delete(g);
    }
  }

  private async answerOn(from: string, link: PeerLink, d: SignalDescription): Promise<void> {
    try {
      await link.setRemoteDescription({ type: d.type, sdp: d.sdp });
      await link.pc.setLocalDescription(await link.pc.createAnswer());
      if (this.inLink !== link) return;
      this.signaling.send({ type: 'answer', to: from, data: { ...link.pc.localDescription!.toJSON(), gen: link.gen, pc: streamPc(from) } });
    } catch (e) {
      console.warn('trả lời stream lỗi', e);
    }
  }

  private onInState(link: PeerLink): void {
    if (this.inLink !== link) return;
    const state = link.pc.connectionState;
    if (state === 'connected') {
      this.watchState.set('connected');
      this.watchRetries = 0;
      clearTimeout(this.watchTimer);
    } else if (state === 'disconnected' || state === 'failed') {
      // Người phát lo chữa (ICE restart / peer mới); mình chỉ hiện "đang nối lại" và canh giờ.
      this.watchState.set('reconnecting');
      this.armWatchTimer();
    }
  }

  private async onCandidate(from: string, d: SignalCandidate): Promise<void> {
    if (this.watching() !== from) return;
    const cur = this.inLink;
    if (cur && d.gen === cur.gen) {
      await cur.addIceCandidate(d).catch((e) => console.warn('addIceCandidate', e));
    } else if (!cur || d.gen > cur.gen) {
      const list = this.early.get(d.gen) ?? [];
      if (list.length < MAX_EARLY_CANDIDATES) list.push(d);
      this.early.set(d.gen, list);
    }
  }

  // ------------------------------------------------------------------ tin từ server

  private onMessage(m: ServerMessage): void {
    switch (m.type) {
      case 'voice-stream-watcher-joined':
        if (!this.live()) break;
        this.setView(m.username, m.view ?? FULL_VIEW); // client cũ không gửi view = chất lượng gốc
        void this.offerTo(m.username).catch((e) => console.warn('offer stream lỗi', e));
        break;
      case 'voice-stream-watcher-view':
        if (!this.live() || !this.views.has(m.username)) break;
        this.setView(m.username, m.view);
        this.applyLimits(m.username);
        break;
      case 'voice-stream-watcher-left':
        this.forgetView(m.username);
        this.closeOut(m.username);
        break;
      case 'voice-stream-ended':
        if (this.watching() === m.streamer) this.endWatch();
        break;
      case 'offer': {
        const s = this.streamerOf(m.data);
        if (s && s === m.from) void this.onOffer(m.from, m.data);
        break;
      }
      case 'answer': {
        const s = this.streamerOf(m.data);
        if (s && s === this.auth.user()) void this.onAnswer(m.from, m.data);
        break;
      }
      case 'ice-candidate': {
        const s = this.streamerOf(m.data);
        if (!s) break;
        if (s === this.auth.user()) {
          const e = this.out.get(m.from);
          if (e && e.peer.gen === m.data.gen) void e.peer.addCandidate(m.data).catch((err) => console.warn('addIceCandidate', err));
        } else {
          void this.onCandidate(m.from, m.data);
        }
        break;
      }
      case 'error':
        this.onError(m.code);
        break;
    }
  }

  /** "stream:<tên>" → tên người phát; kết nối voice (hoặc không có pc) → null, StreamService bỏ qua. */
  private streamerOf(d: { pc?: string }): string | null {
    return d.pc?.startsWith(STREAM_PC_PREFIX) ? d.pc.slice(STREAM_PC_PREFIX.length) : null;
  }

  private async onAnswer(from: string, d: SignalDescription): Promise<void> {
    const e = this.out.get(from);
    // gen khác = answer của peer CŨ đã bỏ → không áp nhầm vào peer mới (chữ Đúp).
    if (!e || e.peer.gen !== d.gen || e.peer.signalingState !== 'have-local-offer' || !d.sdp) return;
    try {
      await e.peer.answer(d.sdp);
      this.applyLimits(from);
    } catch (err) {
      console.warn('áp answer stream lỗi', err);
    }
  }

  private onError(code: string): void {
    const s = this.watching();
    switch (code) {
      case 'STREAM_FULL':
        // Server từ chối (đủ 3 người xem): khoá nút theo số người xem hiện biết, về lưới.
        if (s && !this.inLink) {
          const n = this.voice.currentChannel()?.members.find((x) => x.username === s)?.watchers ?? MAX_STREAM_WATCHERS;
          this.fullFlags.update((f) => ({ ...f, [s]: n }));
          this.endWatch();
        }
        break;
      case 'NOT_LIVE':
        if (s && !this.inLink) {
          this.endWatch();
          this.voice.notice.set({ kind: 'warn', text: this.i.t('stream.err.notLive', { name: this.voice.nameOf(s) }) });
        }
        break;
      default:
        break; // NOT_IN_CHANNEL do VoiceService lo; BAD_MESSAGE là lỗi của mình, không có gì để hiện
    }
  }

  /** Nút "Xem" của người này có bị khoá vì đủ người không. */
  isFull(streamer: string, watchers: number | undefined): boolean {
    const n = watchers ?? 0;
    return n >= MAX_STREAM_WATCHERS || this.fullFlags()[streamer] === n;
  }

  // ------------------------------------------------------------------ đo + dọn

  private async pollStats(): Promise<void> {
    if (this.out.size) {
      const next: Record<string, SenderStats> = {};
      for (const [w, e] of this.out) {
        const stats = await e.peer.stats().catch(() => null);
        if (stats) next[w] = stats;
      }
      this.outStats.set(next);
    }
    const link = this.inLink;
    if (link && link.pc.connectionState === 'connected') {
      const r = await readReceiverStats(link.pc, this.inSample).catch(() => null);
      if (r && this.inLink === link) {
        this.inSample = r.sample;
        this.inStats.set(r.stats);
      }
    } else if (this.inStats()) {
      this.inStats.set(null);
    }
  }

  /** Dọn hết (rời kênh, đóng tab). notify=false: server đã/sẽ tự biết, khỏi gửi tin. */
  private teardown(notify: boolean): void {
    if (this.live() || this.capture() || this.out.size || this.nativeState() !== 'idle') this.stop(notify);
    this.dialogOpen.set(false);
    if (this.watching()) {
      if (notify) this.signaling.send({ type: 'voice-stream-unwatch', streamer: this.watching() });
      this.endWatch();
    }
    this.fullFlags.set({});
  }
}
