import { PeerLink, SelectedRoute, getSelectedRoute } from '../webrtc/webrtc';
import { SignalCandidate, SignalDescription } from '../webrtc/signaling.service';
import { PeerStatus, VOICE_PC } from './voice-protocol';

/** disconnected quá lâu chừng này thì mới khởi động lại ICE (nhiều khi tự hết sau vài giây). */
const DISCONNECT_GRACE_MS = 5_000;
/** Từ lúc có vấn đề đầu tiên mà vẫn chưa nối lại được chừng này → bỏ kết nối, tạo mới (gen+1). */
const REBUILD_AFTER_MS = 15_000;
const MAX_ICE_RESTARTS = 2;
/** Giới hạn số lần dựng lại liên tiếp cho một người (không lặp vô hạn). */
export const MAX_REBUILDS = 3;
/** Opus giọng nói ~40 kbps là dư: mono, 20 ms/frame. Mặc định của Chrome 32 kbps, nâng nhẹ cho rõ hơn. */
const OPUS_MAX_BITRATE = 40_000;

/** V5: một dòng trong panel thống kê từng người. */
export interface PeerDetail {
  user: string;
  state: RTCPeerConnectionState;
  route: SelectedRoute | null;
  rttMs: number | null;
  jitterBufferMs: number | null;
  lossPct: number | null;
  concealPct: number | null;
  inKbps: number | null;
  outKbps: number | null;
}
export interface PeerSample {
  bytesIn: number;
  tsIn: number;
  bytesOut: number;
  tsOut: number;
}

/** VoiceService cung cấp cho từng VoicePeer. */
export interface PeerHost {
  send(type: 'offer' | 'answer' | 'ice-candidate', to: string, data: object): void;
  micTrack(): MediaStreamTrack | null;
  onStatus(user: string, peer: VoicePeer, status: PeerStatus): void;
  onStream(user: string, peer: VoicePeer, stream: MediaStream): void;
  /** Bên GỌI đã hết cách chữa tại chỗ: yêu cầu dựng peer mới với gen+1. */
  onRebuild(user: string, peer: VoicePeer): void;
}

/**
 * Một RTCPeerConnection tới MỘT thành viên khác + tự chữa (V3).
 *
 *  - `weOffered` = mình là bên đã tạo offer cho cặp này. CHỈ bên đó được restart ICE hoặc dựng lại (một
 *    phía cố định → hai bên không bao giờ cùng gửi offer = không glare, như D8). Bên trả lời chỉ trả lời
 *    mọi offer mới hơn tới.
 *  - Một track audio, một transceiver sendrecv: voice không bao giờ đàm phán lại ngoài ICE restart (VD6).
 */
export class VoicePeer {
  readonly link: PeerLink;
  status: PeerStatus = 'connecting';
  /** Dùng cho vòng lặp đo mức nói của người này. */
  stream: MediaStream | null = null;
  private closed = false;
  private restarts = 0;
  private disconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private rebuildTimer: ReturnType<typeof setTimeout> | undefined;
  private everConnected = false;

  constructor(
    readonly user: string,
    readonly gen: number,
    readonly weOffered: boolean,
    iceServers: RTCIceServer[],
    private readonly host: PeerHost,
  ) {
    this.link = new PeerLink(iceServers, gen);
    const pc = this.link.pc;
    pc.addEventListener('track', (e) => {
      this.stream = e.streams[0] ?? new MediaStream([e.track]);
      this.host.onStream(this.user, this, this.stream);
    });
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate && !this.closed) this.host.send('ice-candidate', this.user, { ...e.candidate.toJSON(), gen: this.gen, pc: VOICE_PC });
    });
    pc.addEventListener('connectionstatechange', () => this.onState());
    // Chưa nối được sau REBUILD_AFTER_MS (ví dụ NAT chặn hẳn) cũng là "có vấn đề": coi như vừa mất kết nối.
    this.armRebuild();
  }

  get pc(): RTCPeerConnection {
    return this.link.pc;
  }

  // ---------- Đàm phán ----------

  /** Bên gọi: một transceiver sendrecv mang mic (hoặc chỉ-nhận nếu không có mic). */
  async offer(): Promise<void> {
    const track = this.host.micTrack();
    this.pc.addTransceiver(track ?? 'audio', { direction: 'sendrecv' });
    await this.sendOffer(false);
  }

  private async sendOffer(iceRestart: boolean): Promise<void> {
    if (iceRestart) this.pc.restartIce();
    await this.pc.setLocalDescription(await this.pc.createOffer(iceRestart ? { iceRestart: true } : undefined));
    if (this.closed) return;
    this.host.send('offer', this.user, { ...this.pc.localDescription!.toJSON(), gen: this.gen, pc: VOICE_PC, ...(iceRestart ? { iceRestart: true } : {}) });
  }

  /**
   * Bên trả lời: giống spike. Dùng đúng transceiver audio của m-line mà bên gọi đã mở, gắn mic vào sender
   * của nó, đổi recvonly → sendrecv TRƯỚC khi tạo answer (gọi addTrack sẽ dễ tạo m-line thứ hai).
   * Offer ICE restart tới peer đã có thì chỉ cần setRemote + answer, transceiver đã sẵn.
   */
  async acceptOffer(desc: SignalDescription): Promise<void> {
    const first = !this.everAnswered;
    await this.link.setRemoteDescription({ type: desc.type, sdp: desc.sdp });
    if (first) {
      const t = this.pc.getTransceivers().find((x) => x.receiver.track.kind === 'audio');
      if (!t) throw new Error('Offer không có m-line audio');
      const mic = this.host.micTrack();
      if (mic) await t.sender.replaceTrack(mic);
      t.direction = 'sendrecv';
      this.everAnswered = true;
    }
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    if (this.closed) return;
    this.host.send('answer', this.user, { ...this.pc.localDescription!.toJSON(), gen: this.gen, pc: VOICE_PC });
    this.capBitrate();
  }
  private everAnswered = false;

  async acceptAnswer(desc: SignalDescription): Promise<void> {
    if (this.pc.signalingState !== 'have-local-offer') return; // answer lặp/muộn: bỏ
    await this.link.setRemoteDescription({ type: desc.type, sdp: desc.sdp });
    this.capBitrate();
  }

  async acceptCandidate(c: SignalCandidate): Promise<void> {
    try {
      await this.link.addIceCandidate(c);
    } catch (e) {
      if (!this.closed) console.warn('addIceCandidate lỗi', e);
    }
  }

  /** Đổi mic mà không đàm phán lại (VD7). */
  async replaceMic(track: MediaStreamTrack | null): Promise<void> {
    const t = this.pc.getTransceivers().find((x) => x.receiver.track.kind === 'audio');
    await t?.sender.replaceTrack(track);
  }

  /** Giọng nói ~40 kbps là đủ (tuỳ chọn): đỡ phụ thuộc bitrate mặc định thay đổi theo phiên bản Chrome. */
  private capBitrate(): void {
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'audio' || s.track === null);
    if (!sender) return;
    const p = sender.getParameters();
    if (!p.encodings?.length) return;
    p.encodings[0].maxBitrate = OPUS_MAX_BITRATE;
    sender.setParameters(p).catch(() => undefined);
  }

  // ---------- Đo ----------

  /** audioLevel 0..1 của người này (RTP header level), null nếu chưa có. */
  remoteLevel(): number | null {
    const r = this.pc.getReceivers().find((x) => x.track.kind === 'audio');
    return r?.getSynchronizationSources()[0]?.audioLevel ?? null;
  }

  async rttMs(): Promise<number | null> {
    const stats = await this.pc.getStats();
    let rtt: number | null = null;
    stats.forEach((s) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
    });
    return rtt;
  }

  /**
   * V5: số liệu chi tiết cho panel thống kê. Bitrate không có sẵn (chỉ có byte cộng dồn) nên cần mẫu lần trước:
   * bên gọi giữ `prev` và đưa lại `sample` mới vào lần sau.
   */
  async detail(prev: PeerSample | undefined): Promise<{ detail: PeerDetail; sample: PeerSample }> {
    const report = await this.pc.getStats();
    let inb: Record<string, any> | undefined;
    let outb: Record<string, any> | undefined;
    let rtt: number | null = null;
    report.forEach((s) => {
      if (s.type === 'inbound-rtp' && s.kind === 'audio') inb = s;
      if (s.type === 'outbound-rtp' && s.kind === 'audio') outb = s;
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = Math.round(s.currentRoundTripTime * 1000);
    });
    const route = await getSelectedRoute(this.pc).catch(() => null);
    const sample: PeerSample = {
      bytesIn: inb?.['bytesReceived'] ?? 0,
      tsIn: inb?.['timestamp'] ?? 0,
      bytesOut: outb?.['bytesSent'] ?? 0,
      tsOut: outb?.['timestamp'] ?? 0,
    };
    // bit = byte × 8; timestamp tính bằng ms → kbit/s = bit / ms
    const kbps = (b: number, pb: number | undefined, t: number, pt: number | undefined): number | null =>
      pb != null && pt != null && t > pt ? Math.round(((b - pb) * 8) / (t - pt)) : null;
    const lost = inb?.['packetsLost'] ?? 0;
    const got = inb?.['packetsReceived'] ?? 0;
    const emitted = inb?.['jitterBufferEmittedCount'] ?? 0;
    const total = inb?.['totalSamplesReceived'] ?? 0;
    return {
      sample,
      detail: {
        user: this.user,
        state: this.pc.connectionState,
        route,
        rttMs: rtt ?? route?.rttMs ?? null,
        jitterBufferMs: inb && emitted > 0 ? Math.round(((inb['jitterBufferDelay'] ?? 0) / emitted) * 1000) : null,
        lossPct: inb && lost + got > 0 ? Math.round((lost / (lost + got)) * 1000) / 10 : null,
        concealPct: inb && total > 0 ? Math.round(((inb['concealedSamples'] ?? 0) / total) * 1000) / 10 : null,
        inKbps: inb ? kbps(sample.bytesIn, prev?.bytesIn, sample.tsIn, prev?.tsIn) : null,
        outKbps: outb ? kbps(sample.bytesOut, prev?.bytesOut, sample.tsOut, prev?.tsOut) : null,
      },
    };
  }

  // ---------- Tự chữa (V3) ----------

  private setStatus(s: PeerStatus): void {
    if (this.status === s || this.closed) return;
    this.status = s;
    this.host.onStatus(this.user, this, s);
  }

  private onState(): void {
    if (this.closed) return;
    switch (this.pc.connectionState) {
      case 'connected':
        this.everConnected = true;
        this.restarts = 0;
        clearTimeout(this.disconnectTimer);
        clearTimeout(this.rebuildTimer);
        this.setStatus('connected');
        break;
      case 'disconnected':
        this.setStatus(this.everConnected ? 'reconnecting' : 'connecting');
        this.armRebuild();
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = setTimeout(() => void this.heal(), DISCONNECT_GRACE_MS);
        break;
      case 'failed':
        this.setStatus(this.everConnected ? 'reconnecting' : 'connecting');
        this.armRebuild();
        void this.heal();
        break;
    }
  }

  /** Hẹn giờ "dựng lại" tính từ vấn đề đầu tiên (không đặt lại nếu đã hẹn rồi). */
  private armRebuild(): void {
    if (this.rebuildTimer || this.closed) return;
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = undefined;
      if (this.closed || this.pc.connectionState === 'connected') return;
      if (this.weOffered) this.host.onRebuild(this.user, this);
      else this.setStatus('failed'); // bên trả lời chỉ chờ offer mới; hiện "lỗi" để người dùng thấy
    }, REBUILD_AFTER_MS);
  }

  /** Bên gọi: restart ICE tối đa 2 lần, hết thì để hẹn giờ rebuild lo. Bên trả lời: chỉ chờ. */
  private async heal(): Promise<void> {
    if (this.closed || this.pc.connectionState === 'connected' || !this.weOffered) return;
    if (this.restarts >= MAX_ICE_RESTARTS) return;
    if (this.pc.signalingState !== 'stable') return; // đang giữa một lần đàm phán
    this.restarts++;
    try {
      await this.sendOffer(true);
    } catch (e) {
      if (!this.closed) console.warn('ICE restart lỗi', e);
    }
    // failed rồi mà vẫn chưa nối lại thì thử lượt tiếp sau một nhịp (tối đa MAX_ICE_RESTARTS).
    clearTimeout(this.disconnectTimer);
    this.disconnectTimer = setTimeout(() => void this.heal(), DISCONNECT_GRACE_MS);
  }

  /** Luôn đóng hẳn: không bao giờ để hai peer sống cho một người. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.disconnectTimer);
    clearTimeout(this.rebuildTimer);
    this.link.close();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
