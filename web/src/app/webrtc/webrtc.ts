/**
 * Helper WebRTC dùng chung cho trang Share và View (GĐ1: chưa có signaling server).
 */

/** GĐ1 chạy 2 tab trên cùng máy nên không cần STUN/TURN. GĐ3 sẽ thêm STUN. */
export const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

/**
 * Đợi ICE gathering xong để SDP chứa đủ mọi candidate ("non-trickle ICE").
 *
 * Vì sao: GĐ1 copy/paste tay. Nếu gửi candidate dần dần (trickle), bạn phải copy
 * thêm nhiều lần nữa. Đợi gom đủ → chỉ copy đúng 2 lần: offer và answer.
 * GĐ2 có WebSocket thì chuyển sang trickle ICE để kết nối nhanh hơn.
 */
export function waitForIceGatheringComplete(pc: RTCPeerConnection, timeoutMs = 5000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    // Timeout: có mạng gather rất lâu (adapter ảo, VPN...). Hết giờ thì dùng những candidate đã có.
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/** Chuyển SDP sang text để copy. Giữ dạng JSON để bạn đọc được nội dung SDP. */
export function serializeDescription(desc: RTCSessionDescription | null): string {
  if (!desc) return '';
  return JSON.stringify({ type: desc.type, sdp: desc.sdp });
}

/** Đọc text người dùng dán vào. Ném lỗi dễ hiểu nếu dán sai. */
export function parseDescription(text: string, expected: RTCSdpType): RTCSessionDescriptionInit {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new Error('Không đọc được: hãy dán nguyên văn đoạn JSON đã copy.');
  }
  const desc = parsed as Partial<RTCSessionDescriptionInit>;
  if (desc.type !== expected || typeof desc.sdp !== 'string') {
    throw new Error(`Cần dán "${expected}", nhưng nhận được "${desc.type ?? 'không rõ'}".`);
  }
  return { type: desc.type, sdp: desc.sdp };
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
