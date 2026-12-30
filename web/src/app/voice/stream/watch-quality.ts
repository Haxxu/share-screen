/** Phía NGƯỜI XEM (AD11): chọn chất lượng xin từ người phát. */
export type WatchQuality = 'auto' | 'saver' | 'sharp';
export const WATCH_QUALITIES: WatchQuality[] = ['auto', 'saver', 'sharp'];
export const WATCH_QUALITY_KEY = 'watchQuality';

/** navigator.connection chỉ có trên Chrome (Android báo type = 'cellular'); lib.dom chưa khai báo. */
export type NetworkInfo = EventTarget & { type?: string };
export function networkInfo(): NetworkInfo | undefined {
  return (navigator as Navigator & { connection?: NetworkInfo }).connection;
}

export function isPhone(): boolean {
  if (window.AndroidCall || window.AndroidScreen) return true; // app Android của mình
  return matchMedia('(pointer: coarse)').matches && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/** Điện thoại mặc định Auto; máy tính mặc định chất lượng gốc (như trước). */
export function initialWatchQuality(): WatchQuality {
  const saved = localStorage.getItem(WATCH_QUALITY_KEY) as WatchQuality | null;
  return saved && WATCH_QUALITIES.includes(saved) ? saved : isPhone() ? 'auto' : 'sharp';
}

export function limitsOfQuality(q: WatchQuality, cellular: boolean): { maxShortSide: number; maxFps: number } {
  if (q === 'sharp') return { maxShortSide: 0, maxFps: 0 };
  return { maxShortSide: q === 'saver' || cellular ? 720 : 1080, maxFps: 30 };
}
