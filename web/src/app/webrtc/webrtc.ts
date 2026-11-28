/**
 * Helper WebRTC dùng chung cho trang Share và View.
 * GĐ1 dùng non-trickle ICE + copy/paste SDP (xem git history). GĐ2: trickle ICE qua WebSocket.
 */

/**
 * ICE server do SIGNALING SERVER cấp (trong tin room-created / joined): STUN + TURN với credential ngắn hạn.
 * Không ghi TURN secret ở đây: code Angular ai cũng đọc được (DevTools). Đây chỉ là mặc định khi chưa có.
 * STUN: "soi gương" tìm IP public (srflx). TURN: chuyển tiếp video khi NAT chặn P2P (relay, tốn tiền).
 */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

/** Đường kết nối ICE đang được dùng. host = LAN, srflx = qua IP public (P2P), relay = qua TURN. */
export interface SelectedRoute {
  local: string;
  remote: string;
  protocol: string;
  rttMs: number | null;
}

/** Đọc candidate pair đang được chọn từ getStats() (DESIGN GĐ3: biết đi P2P hay qua TURN). */
export async function getSelectedRoute(pc: RTCPeerConnection): Promise<SelectedRoute | null> {
  const stats = await pc.getStats();
  let pairId: string | undefined;
  stats.forEach((s) => {
    if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
  });
  const pair = pairId ? stats.get(pairId) : undefined;
  if (!pair) return null;
  const local = stats.get(pair.localCandidateId);
  const remote = stats.get(pair.remoteCandidateId);
  return {
    local: local?.candidateType ?? '?',
    remote: remote?.candidateType ?? '?',
    protocol: local?.protocol ?? '?',
    rttMs: pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
  };
}

/** @param t hàm dịch (i18n): nhận khoá 'route.turn' / 'route.lan' / 'route.p2p'. */
export function describeRoute(r: SelectedRoute | null, t: (key: string) => string = (k) => k): string {
  if (!r) return '';
  const kind =
    r.local === 'relay' || r.remote === 'relay' ? t('route.turn') : r.local === 'host' && r.remote === 'host' ? t('route.lan') : t('route.p2p');
  return `${r.local} ↔ ${r.remote} · ${r.protocol.toUpperCase()} · ${kind}${r.rttMs != null ? ` · RTT ${r.rttMs} ms` : ''}`;
}

/**
 * Một RTCPeerConnection + hàng đợi ICE candidate.
 *
 * Vì sao cần hàng đợi (DESIGN #15): GĐ2 dùng trickle ICE, candidate có thể tới TRƯỚC khi
 * setRemoteDescription chạy xong (nó là async). addIceCandidate lúc đó sẽ ném lỗi
 * "remote description was null" → giữ candidate lại, áp dụng sau khi có remote description.
 */
export class PeerLink {
  readonly pc: RTCPeerConnection;
  private pending: RTCIceCandidateInit[] = [];

  /**
   * @param gen thế hệ của kết nối (GĐ6): tăng mỗi lần tạo kết nối mới. Tin signaling mang gen khác
   *            với kết nối hiện tại là tin của kết nối CŨ → bỏ qua.
   */
  constructor(
    iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS,
    readonly gen = 0,
  ) {
    this.pc = new RTCPeerConnection({ iceServers });
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    await this.pc.setRemoteDescription(desc);
    const queued = this.pending;
    this.pending = [];
    for (const candidate of queued) {
      await this.pc.addIceCandidate(candidate);
    }
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc.remoteDescription) {
      this.pending.push(candidate);
      return;
    }
    await this.pc.addIceCandidate(candidate);
  }

  close(): void {
    this.pending = [];
    this.pc.close();
  }
}

/** Dừng mọi track: tắt thanh "đang chia sẻ" của Chrome và giải phóng encoder. */
export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Mô tả ngắn một track (dùng cho spike âm thanh và kiểm tra độ phân giải). */
export function describeTrack(track: MediaStreamTrack): string {
  const s = track.getSettings();
  if (track.kind === 'video') {
    return `video · ${s.width}×${s.height} @ ${s.frameRate ?? '?'}fps · surface=${s.displaySurface ?? '?'} · "${track.label}"`;
  }
  return `audio · ${s.channelCount ?? '?'}ch · ${s.sampleRate ?? '?'}Hz · "${track.label}"`;
}
