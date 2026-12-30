interface Entry {
  stream: MediaStream;
  /** Chrome chỉ đưa stream WebRTC từ xa vào Web Audio khi có một phần tử media đang "tiêu thụ" nó (xem live-player). */
  el: HTMLAudioElement;
  source: MediaStreamAudioSourceNode | null;
  gain: GainNode | null;
  volume: number;
}

type SinkCtx = AudioContext & { setSinkId?: (id: string | { type: 'none' }) => Promise<void> };
type SinkEl = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

/**
 * Đường ra âm thanh của voice: MediaStreamSource → GainNode từng người (0–4.0) → master → limiter → loa.
 *
 * Deafen = master gain 0. Loa chọn qua AudioContext.setSinkId; trình duyệt chưa có thì lùi về
 * HTMLMediaElement.setSinkId (bỏ Web Audio: âm lượng tối đa 100 %).
 */
export class AudioOut {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly entries = new Map<string, Entry>();
  private deafened = false;
  private outputId = '';

  /** PHẢI tạo trong một thao tác người dùng (bấm vào kênh): autoplay policy. */
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    // Âm lượng > 100 %: giọng đã được AGC chuẩn hoá ở máy người nói nên chỉ cần chặn đỉnh để khỏi rè
    // (clipping). Dùng limiter 20:1 ngưỡng -1 dB, phản ứng 1 ms như live-player, nhưng BỎ compressor
    // 8:1 của video: nó nhuộm màu giọng nói ngay cả ở 100 % và tạo bước nhảy âm lượng khi vừa qua 100 %.
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;
    this.master.connect(limiter);
    limiter.connect(this.ctx.destination);
    void this.ctx.resume();
  }

  /** 'suspended' hoặc 'interrupted' (bị hệ điều hành ngắt) → xin chạy lại; phần tử audio cũng có thể đã bị dừng. */
  resume(): void {
    if (this.ctx.state === 'closed') return;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    for (const e of this.entries.values()) if (e.el.paused) void e.el.play().catch(() => undefined);
  }

  /** Dùng HTMLMediaElement thay Web Audio? Chỉ khi chọn loa riêng mà AudioContext chưa hỗ trợ setSinkId. */
  private get elementMode(): boolean {
    return !!this.outputId && !(this.ctx as SinkCtx).setSinkId && 'setSinkId' in HTMLMediaElement.prototype;
  }

  attach(user: string, stream: MediaStream, volume: number): void {
    this.detach(user);
    const el = new Audio() as SinkEl;
    el.srcObject = stream;
    el.muted = true; // âm thanh thật đi qua Web Audio, phần tử này chỉ để Chrome chịu cấp stream
    void el.play().catch(() => undefined);
    const entry: Entry = { stream, el, source: null, gain: null, volume };
    this.entries.set(user, entry);
    this.wire(entry);
  }

  private wire(e: Entry): void {
    e.source?.disconnect();
    e.gain?.disconnect();
    e.source = null;
    e.gain = null;
    if (this.elementMode) {
      e.el.muted = this.deafened;
      e.el.volume = Math.min(1, e.volume);
      void (e.el as SinkEl).setSinkId?.(this.outputId).catch(() => undefined);
      return;
    }
    e.el.muted = true;
    e.source = this.ctx.createMediaStreamSource(e.stream);
    e.gain = this.ctx.createGain();
    e.gain.gain.value = e.volume;
    e.source.connect(e.gain);
    e.gain.connect(this.master);
  }

  setVolume(user: string, v: number): void {
    const e = this.entries.get(user);
    if (!e) return;
    e.volume = v;
    if (e.gain) e.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    else e.el.volume = Math.min(1, v);
  }

  setDeafened(d: boolean): void {
    this.deafened = d;
    this.master.gain.setTargetAtTime(d ? 0 : 1, this.ctx.currentTime, 0.02);
    if (this.elementMode) for (const e of this.entries.values()) e.el.muted = d;
  }

  /** '' = mặc định hệ thống. Lỗi (thiết bị biến mất) → giữ thiết bị cũ, không làm hỏng cuộc gọi. */
  async setOutput(deviceId: string): Promise<void> {
    const before = this.elementMode;
    this.outputId = deviceId;
    const sinkCtx = this.ctx as SinkCtx;
    try {
      if (sinkCtx.setSinkId) await sinkCtx.setSinkId(deviceId);
    } catch (e) {
      console.warn('setSinkId lỗi', e);
    }
    if (before !== this.elementMode || this.elementMode) for (const e of this.entries.values()) this.wire(e);
  }

  /**
   * V5: chuông vào/rời kênh, tổng hợp bằng Web Audio (không cần file). Đi qua master + limiter + loa đã chọn của
   * AudioContext, nên deafen (master = 0) câm luôn chuông. Vào = hai nốt đi lên, rời = hai nốt đi xuống; nhỏ và ngắn.
   */
  chime(kind: 'join' | 'leave'): void {
    if (this.deafened || this.ctx.state === 'closed') return;
    void this.ctx.resume();
    const [f1, f2] = kind === 'join' ? [587, 880] : [659, 440];
    const t0 = this.ctx.currentTime + 0.01;
    [f1, f2].forEach((freq, k) => {
      const t = t0 + k * 0.11;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      // Lên nhanh 10 ms rồi tắt dần: tránh tiếng "tách" ở đầu/cuối.
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.2);
      osc.onended = () => g.disconnect();
    });
  }

  detach(user: string): void {
    const e = this.entries.get(user);
    if (!e) return;
    e.source?.disconnect();
    e.gain?.disconnect();
    e.el.srcObject = null;
    this.entries.delete(user);
  }

  close(): void {
    for (const u of [...this.entries.keys()]) this.detach(u);
    void this.ctx.close();
  }
}
