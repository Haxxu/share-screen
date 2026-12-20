/**
 * Đọc số liệu video phía GỬI từ getStats() (GĐ4). Gọi mỗi giây cho từng peer.
 *
 * getStats() trả về một "bản đồ" nhiều loại báo cáo, nối với nhau bằng id:
 *   outbound-rtp (video mình gửi) ──codecId──▶ codec
 *        └──remoteId──▶ remote-inbound-rtp (bên NHẬN báo ngược lại: RTT, mất gói, jitter)
 *
 * Bitrate không có sẵn: chỉ có bytesSent CỘNG DỒN → phải lấy hiệu giữa 2 lần đo / thời gian.
 */

export interface SenderStats {
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  targetKbps: number | null;
  /** Vì sao encoder đang hạ chất lượng: none / cpu / bandwidth / other. */
  limitation: string;
  encoder: string;
  /** true = encode bằng phần cứng (card đồ hoạ). */
  hardware: boolean | null;
  codec: string;
  rttMs: number | null;
  lossPct: number | null;
  jitterMs: number | null;
}

/** Mẫu lần đo trước, để tính bitrate. */
export interface StatsSample {
  bytesSent: number;
  timestamp: number;
}

export async function readSenderStats(
  pc: RTCPeerConnection,
  prev: StatsSample | undefined,
): Promise<{ stats: SenderStats; sample: StatsSample } | null> {
  const report = await pc.getStats();
  let out: Record<string, any> | undefined;
  report.forEach((s) => {
    if (s.type === 'outbound-rtp' && s.kind === 'video') out = s;
  });
  if (!out) return null;

  const remote = out['remoteId'] ? report.get(out['remoteId']) : undefined;
  const codec = out['codecId'] ? report.get(out['codecId']) : undefined;

  const sample: StatsSample = { bytesSent: out['bytesSent'] ?? 0, timestamp: out['timestamp'] };
  let bitrateKbps: number | null = null;
  if (prev && sample.timestamp > prev.timestamp) {
    // bit = byte × 8; timestamp tính bằng ms → kbit/s = bit / ms
    bitrateKbps = Math.round(((sample.bytesSent - prev.bytesSent) * 8) / (sample.timestamp - prev.timestamp));
  }

  return {
    sample,
    stats: {
      width: out['frameWidth'] ?? null,
      height: out['frameHeight'] ?? null,
      fps: out['framesPerSecond'] ?? null,
      bitrateKbps,
      targetKbps: out['targetBitrate'] != null ? Math.round(out['targetBitrate'] / 1000) : null,
      limitation: out['qualityLimitationReason'] ?? '?',
      encoder: out['encoderImplementation'] ?? '?',
      hardware: out['powerEfficientEncoder'] ?? null,
      codec: codec?.mimeType?.replace('video/', '') ?? '?',
      rttMs: remote?.roundTripTime != null ? Math.round(remote.roundTripTime * 1000) : null,
      // fractionLost: tỉ lệ mất gói trong khoảng báo cáo gần nhất (0–1), do bên nhận gửi về qua RTCP
      lossPct: remote?.fractionLost != null ? Math.round(remote.fractionLost * 1000) / 10 : null,
      jitterMs: remote?.jitter != null ? Math.round(remote.jitter * 1000) : null,
    },
  };
}

/** Số liệu video phía NHẬN (người xem Go Live): overlay trên player. */
export interface ReceiverStats {
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  codec: string;
  lossPct: number | null;
  jitterMs: number | null;
  rttMs: number | null;
}

export interface ReceiverSample {
  bytesReceived: number;
  timestamp: number;
}

/** inbound-rtp là bản "đối xứng" của outbound-rtp: bitrate vẫn phải lấy hiệu của bytesReceived cộng dồn. */
export async function readReceiverStats(
  pc: RTCPeerConnection,
  prev: ReceiverSample | undefined,
): Promise<{ stats: ReceiverStats; sample: ReceiverSample } | null> {
  const report = await pc.getStats();
  let inb: Record<string, any> | undefined;
  let rtt: number | null = null;
  report.forEach((s) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video') inb = s;
    if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = Math.round(s.currentRoundTripTime * 1000);
  });
  if (!inb) return null;
  const codec = inb['codecId'] ? report.get(inb['codecId']) : undefined;
  const sample: ReceiverSample = { bytesReceived: inb['bytesReceived'] ?? 0, timestamp: inb['timestamp'] };
  let bitrateKbps: number | null = null;
  if (prev && sample.timestamp > prev.timestamp) {
    bitrateKbps = Math.round(((sample.bytesReceived - prev.bytesReceived) * 8) / (sample.timestamp - prev.timestamp));
  }
  const lost = inb['packetsLost'] ?? 0;
  const got = inb['packetsReceived'] ?? 0;
  return {
    sample,
    stats: {
      width: inb['frameWidth'] ?? null,
      height: inb['frameHeight'] ?? null,
      fps: inb['framesPerSecond'] ?? null,
      bitrateKbps,
      codec: codec?.mimeType?.replace('video/', '') ?? '?',
      lossPct: lost + got > 0 ? Math.round((lost / (lost + got)) * 1000) / 10 : null,
      jitterMs: inb['jitter'] != null ? Math.round(inb['jitter'] * 1000) : null,
      rttMs: rtt,
    },
  };
}
