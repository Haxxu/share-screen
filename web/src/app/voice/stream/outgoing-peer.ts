import { CodecChoice, ContentMode, QualityPreset, applyEncodingLimits, preferCodec } from '../../webrtc/capture';
import { SenderStats, StatsSample, readSenderStats } from '../../webrtc/stats';
import { PeerLink } from '../../webrtc/webrtc';
import { SendLimits } from './view-limits';

/**
 * Một kết nối sendonly tới MỘT người xem, nhìn từ StreamService. Hai bản cài đặt:
 *  - BrowserOutgoingPeer: RTCPeerConnection trong trang (máy tính, getDisplayMedia).
 *  - NativeOutgoingPeer (native-peer.ts): điện thoại, kết nối nằm trong app Android, trang chỉ chuyển SDP/ICE.
 * Signaling, gen, ICE restart, dựng lại và giới hạn theo người xem giống hệt nhau cho cả hai.
 */
export interface OutgoingPeer {
  readonly gen: number;
  readonly connectionState: RTCPeerConnectionState;
  readonly signalingState: RTCSignalingState;
  /** Tạo offer (đã setLocalDescription) và trả SDP. */
  offer(iceRestart: boolean): Promise<string>;
  answer(sdp: string): Promise<void>;
  addCandidate(c: RTCIceCandidateInit): Promise<void>;
  /** Gọi nhiều lần được; lần gọi sau cùng thắng. */
  setLimits(limits: SendLimits, preset: QualityPreset, mode: ContentMode): Promise<void>;
  stats(): Promise<SenderStats | null>;
  close(): void;
}

export interface OutgoingEvents {
  candidate(c: RTCIceCandidateInit): void;
  stateChange(): void;
  /** Kết nối hỏng theo cách không tự chữa được (bản native báo lỗi). */
  failed(): void;
}

export class BrowserOutgoingPeer implements OutgoingPeer {
  private readonly link: PeerLink;
  private sample?: StatsSample;
  /**
   * getParameters → sửa → setParameters là một "giao dịch": hai lần chạy chen nhau thì lần sau bị từ chối
   * (InvalidStateError). Xếp hàng mọi lần đổi; wanted luôn là bản mới nhất nên bản cũ không đè bản mới.
   */
  private queue: Promise<void> = Promise.resolve();
  private wanted?: { limits: SendLimits; preset: QualityPreset; mode: ContentMode };

  constructor(
    iceServers: RTCIceServer[],
    readonly gen: number,
    stream: MediaStream,
    codec: CodecChoice,
    /** Người xem đã xin giới hạn từ đầu: áp ngay trong lần đàm phán đầu, không để lọt một đoạn chất lượng gốc. */
    initial: SendLimits | null,
    events: OutgoingEvents,
  ) {
    this.link = new PeerLink(iceServers, gen);
    const pc = this.link.pc;
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) events.candidate(e.candidate.toJSON());
    });
    pc.addEventListener('connectionstatechange', () => events.stateChange());
    // sendonly: người xem không gửi gì lại; tránh m-line sendrecv thừa của addTrack.
    for (const track of stream.getTracks()) {
      const init: RTCRtpTransceiverInit = { direction: 'sendonly', streams: [stream] };
      if (initial && track.kind === 'video') {
        init.sendEncodings = [
          { maxBitrate: initial.maxBitrate, maxFramerate: initial.maxFps, scaleResolutionDownBy: initial.scaleDownBy, active: initial.active },
        ];
      }
      pc.addTransceiver(track, init);
    }
    preferCodec(pc, codec);
  }

  get connectionState(): RTCPeerConnectionState {
    return this.link.pc.connectionState;
  }

  get signalingState(): RTCSignalingState {
    return this.link.pc.signalingState;
  }

  async offer(iceRestart: boolean): Promise<string> {
    if (iceRestart) this.link.pc.restartIce(); // offer kế tiếp có ufrag/pwd mới → hai bên thu thập lại đường đi
    await this.link.pc.setLocalDescription();
    return this.link.pc.localDescription!.sdp;
  }

  answer(sdp: string): Promise<void> {
    return this.link.setRemoteDescription({ type: 'answer', sdp });
  }

  addCandidate(c: RTCIceCandidateInit): Promise<void> {
    return this.link.addIceCandidate(c);
  }

  setLimits(limits: SendLimits, preset: QualityPreset, mode: ContentMode): Promise<void> {
    this.wanted = { limits, preset, mode };
    const run = this.queue.then(async () => {
      const w = this.wanted;
      if (!w || this.link.pc.signalingState === 'closed') return;
      await applyEncodingLimits(this.link.pc, w.preset, w.mode, w.limits);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async stats(): Promise<SenderStats | null> {
    if (this.connectionState !== 'connected') return null;
    const r = await readSenderStats(this.link.pc, this.sample);
    if (!r) return null;
    this.sample = r.sample;
    return r.stats;
  }

  close(): void {
    this.link.close();
  }
}
