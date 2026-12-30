import { Subscription } from 'rxjs';
import { ContentMode, QualityPreset } from '../../webrtc/capture';
import { SenderStats } from '../../webrtc/stats';
import { AndroidScreen, NativeEvent, NativeStats } from './android-screen';
import { OutgoingEvents, OutgoingPeer } from './outgoing-peer';
import { SendLimits } from './view-limits';

/** Rộng rãi: trang ẩn (đang dùng app khác) bị hạ timer, không được vì thế mà coi native là chết. */
const OFFER_TIMEOUT_MS = 15_000;
const STATS_TIMEOUT_MS = 3_000;

interface Waiting {
  type: 'peer-offer' | 'peer-stats';
  resolve(e: NativeEvent): void;
  reject(err: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export class NativeOutgoingPeer implements OutgoingPeer {
  connectionState: RTCPeerConnectionState = 'new';
  /** Tự theo dõi theo tin đã gửi/nhận: không phụ thuộc peer-state tới sớm hay muộn. */
  signalingState: RTCSignalingState = 'stable';
  private readonly id: string;
  private readonly sub: Subscription;
  private readonly waiting = new Set<Waiting>();
  /** Candidate của người xem tới trước answer: giữ lại (như PeerLink). */
  private pending: RTCIceCandidateInit[] = [];
  private answered = false;
  private closed = false;
  private sample?: { bytesSent: number; at: number };

  constructor(
    private readonly native: AndroidScreen,
    watcher: string,
    readonly gen: number,
    iceServers: RTCIceServer[],
    codec: string,
    limits: SendLimits,
    private readonly events: OutgoingEvents,
  ) {
    this.id = `${watcher}:${gen}`;
    this.sub = native.events$.subscribe((e) => this.onEvent(e));
    native.send({ type: 'peer-open', id: this.id, iceServers, codec, limits });
  }

  async offer(iceRestart: boolean): Promise<string> {
    const reply = this.expect('peer-offer', OFFER_TIMEOUT_MS);
    this.native.send({ type: 'peer-offer', id: this.id, iceRestart });
    const e = await reply;
    if (e.type !== 'peer-offer') throw new Error('peer-offer');
    this.signalingState = 'have-local-offer';
    return e.sdp;
  }

  answer(sdp: string): Promise<void> {
    this.native.send({ type: 'peer-answer', id: this.id, sdp });
    this.signalingState = 'stable';
    this.answered = true;
    for (const candidate of this.pending) this.native.send({ type: 'peer-candidate', id: this.id, candidate });
    this.pending = [];
    return Promise.resolve();
  }

  addCandidate(c: RTCIceCandidateInit): Promise<void> {
    const candidate = { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex };
    if (this.answered) this.native.send({ type: 'peer-candidate', id: this.id, candidate });
    else this.pending.push(candidate);
    return Promise.resolve();
  }

  setLimits(limits: SendLimits, _preset: QualityPreset, _mode: ContentMode): Promise<void> {
    if (!this.closed) this.native.send({ type: 'peer-limits', id: this.id, limits });
    return Promise.resolve();
  }

  async stats(): Promise<SenderStats | null> {
    if (this.closed || this.connectionState !== 'connected') return null;
    const reply = this.expect('peer-stats', STATS_TIMEOUT_MS);
    this.native.send({ type: 'peer-stats', id: this.id });
    const s = (await reply) as NativeStats;
    const at = performance.now();
    const bytes = s.bytesSent ?? 0;
    // bit / ms = kbit/s
    const kbps = this.sample && at > this.sample.at ? Math.max(0, Math.round(((bytes - this.sample.bytesSent) * 8) / (at - this.sample.at))) : null;
    this.sample = { bytesSent: bytes, at };
    return {
      width: s.width,
      height: s.height,
      fps: s.fps,
      bitrateKbps: kbps,
      targetKbps: null,
      limitation: s.limitation ?? '?',
      encoder: s.encoder ?? '?',
      hardware: null,
      codec: s.codec?.replace('video/', '') ?? '?',
      rttMs: s.rttMs,
      lossPct: null,
      jitterMs: null,
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.sub.unsubscribe();
    for (const w of [...this.waiting]) this.settle(w, null);
    this.native.send({ type: 'peer-close', id: this.id });
    this.connectionState = 'closed';
    this.signalingState = 'closed';
  }

  private expect(type: Waiting['type'], timeoutMs: number): Promise<NativeEvent> {
    return new Promise((resolve, reject) => {
      const w: Waiting = { type, resolve, reject, timer: setTimeout(() => this.settle(w, null), timeoutMs) };
      this.waiting.add(w);
    });
  }

  /** e = null: hết giờ / lỗi / đóng. */
  private settle(w: Waiting, e: NativeEvent | null): void {
    if (!this.waiting.delete(w)) return;
    clearTimeout(w.timer);
    if (e) w.resolve(e);
    else w.reject(new Error(`AndroidScreen: không có trả lời ${w.type} (${this.id})`));
  }

  private onEvent(e: NativeEvent): void {
    if (!('id' in e) || e.id !== this.id) return; // id lạ / của peer đã bỏ
    switch (e.type) {
      case 'peer-candidate':
        this.events.candidate(e.candidate);
        break;
      case 'peer-state':
        if (e.connection !== this.connectionState) {
          this.connectionState = e.connection;
          this.events.stateChange();
        }
        break;
      case 'peer-offer':
      case 'peer-stats':
        for (const w of [...this.waiting]) if (w.type === e.type) this.settle(w, e);
        break;
      case 'peer-error': {
        // Lỗi ở candidate/limits/stats không làm chết kết nối; open/offer/answer thì có.
        const fatal = /open|offer|answer/.test(e.op);
        if (fatal || /stats/.test(e.op)) for (const w of [...this.waiting]) this.settle(w, null);
        if (fatal) this.events.failed();
        break;
      }
    }
  }
}
