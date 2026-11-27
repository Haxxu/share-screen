/**
 * Helper WebRTC dùng chung cho trang Share và View.
 * GĐ1 dùng non-trickle ICE + copy/paste SDP (xem git history). GĐ2: trickle ICE qua WebSocket.
 */

/** Vẫn chạy trên cùng máy/LAN nên chưa cần STUN/TURN. GĐ3 sẽ thêm STUN. */
export const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

/**
 * Một RTCPeerConnection + hàng đợi ICE candidate.
 *
 * Vì sao cần hàng đợi (DESIGN #15): GĐ2 dùng trickle ICE, candidate có thể tới TRƯỚC khi
 * setRemoteDescription chạy xong (nó là async). addIceCandidate lúc đó sẽ ném lỗi
 * "remote description was null" → giữ candidate lại, áp dụng sau khi có remote description.
 */
export class PeerLink {
  readonly pc = new RTCPeerConnection(RTC_CONFIG);
  private pending: RTCIceCandidateInit[] = [];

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
