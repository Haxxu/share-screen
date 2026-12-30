/**
 * AD10: người xem xin chất lượng cho RIÊNG mình, người phát đổi nó thành giới hạn encoder của sender tới người đó.
 * Toàn hàm thuần, không đụng DOM.
 */
export interface ViewRequest {
  /** Cạnh NGẮN tối đa (0 = gốc). Dùng cạnh ngắn để luồng dọc của điện thoại co đúng. */
  maxShortSide: number;
  /** fps tối đa (0 = gốc). */
  maxFps: number;
  /** Trang người xem đang ẩn: ngừng gửi HÌNH, tiếng vẫn gửi. */
  paused: boolean;
  /** Người xem là điện thoại: codec 'auto' thì đưa H.264 lên trước (AD13). */
  mobile: boolean;
}

export const FULL_VIEW: ViewRequest = { maxShortSide: 0, maxFps: 0, paused: false, mobile: false };

/** Thứ đang được chụp: kích thước THẬT của track, fps và trần bitrate của preset người phát. */
export interface SourceInfo {
  width: number;
  height: number;
  fps: number;
  maxBitrate: number;
}

/** Đúng dạng `limits` trong hợp đồng AndroidScreen. */
export interface SendLimits {
  maxBitrate: number;
  maxFps: number;
  scaleDownBy: number;
  active: boolean;
}

/** 720p30 ≈ 1.5 Mbps, 1080p30 ≈ 3.4 Mbps: thấp hơn preset người phát (0.07) vì màn hình điện thoại nhỏ. */
const VIEW_BITS_PER_PIXEL = 0.054;
const VIEW_MIN_BITRATE = 300_000;

export function isLimited(v: ViewRequest): boolean {
  return v.maxShortSide > 0 || v.maxFps > 0;
}

export function sendLimits(source: SourceInfo, view: ViewRequest): SendLimits {
  const short = Math.min(source.width, source.height);
  const scaleDownBy = view.maxShortSide > 0 && short > 0 ? Math.max(1, short / view.maxShortSide) : 1;
  const maxFps = view.maxFps > 0 ? Math.min(source.fps, view.maxFps) : source.fps;
  let maxBitrate = source.maxBitrate;
  if (isLimited(view) && short > 0) {
    const pixels = (source.width / scaleDownBy) * (source.height / scaleDownBy);
    const derived = Math.round((pixels * maxFps * VIEW_BITS_PER_PIXEL) / 100_000) * 100_000;
    maxBitrate = Math.min(source.maxBitrate, Math.max(VIEW_MIN_BITRATE, derived));
  }
  return { maxBitrate, maxFps, scaleDownBy, active: !view.paused };
}
