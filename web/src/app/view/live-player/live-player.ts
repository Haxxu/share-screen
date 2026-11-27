import { Component, DestroyRef, ElementRef, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';

const VOLUME_KEY = 'playerVolume';
const HIDE_AFTER_MS = 3000;
const DOUBLE_TAP_MS = 300;

function loadVolume(): number {
  const v = Number(localStorage.getItem(VOLUME_KEY));
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1;
}

/**
 * Player cho video LIVE. Bỏ controls mặc định của trình duyệt (thanh tua, nút pause vô nghĩa với livestream).
 *
 * Desktop: di chuột hiện thanh điều khiển · double-click / F = toàn màn hình · M = tắt tiếng · ↑↓ = âm lượng.
 * Điện thoại: chạm = hiện/ẩn thanh điều khiển · chạm đúp = toàn màn hình (tự xoay ngang) · nút to.
 *
 * Toàn màn hình áp lên CẢ KHUNG (host), không phải riêng <video>: nếu chỉ <video> fullscreen thì
 * thanh điều khiển tự làm sẽ biến mất, trình duyệt lại hiện controls mặc định của nó.
 */
@Component({
  selector: 'app-live-player',
  imports: [SrcObjectDirective],
  templateUrl: './live-player.html',
  styleUrl: './live-player.css',
  host: {
    tabindex: '0', // nhận phím tắt khi đã click vào player
    '[class.idle]': '!controlsVisible()',
    '[class.fullscreen]': 'isFullscreen()',
    '(mousemove)': 'poke()',
    '(keydown)': 'onKey($event)',
    '(document:fullscreenchange)': 'onFullscreenChange()',
  },
})
export class LivePlayer {
  readonly stream = input.required<MediaStream | null>();
  /** Báo độ phân giải thật của video (đổi khi encoder hạ/nâng chất lượng). */
  readonly resolution = output<string>();

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');

  // Chrome chặn autoplay CÓ TIẾNG → luôn bắt đầu muted, người xem bấm để bật.
  protected readonly muted = signal(true);
  protected readonly volume = signal(loadVolume());
  protected readonly controlsVisible = signal(true);
  protected readonly isFullscreen = signal(false);

  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private lastTap = 0;
  private lastPointerType = 'mouse';

  constructor() {
    // volume là DOM property, không có attribute tương ứng → gán bằng effect (giống srcObject).
    effect(() => {
      this.video().nativeElement.volume = this.volume();
    });
    this.poke();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.hideTimer));
  }

  /** Có tương tác → hiện thanh điều khiển, 3 giây không động gì thì ẩn. */
  protected poke(): void {
    this.controlsVisible.set(true);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.controlsVisible.set(false), HIDE_AFTER_MS);
  }

  protected toggleMute(): void {
    if (this.muted() && this.volume() === 0) this.setVolume(0.5);
    this.muted.update((m) => !m);
    this.poke();
  }

  protected setVolume(value: number): void {
    const v = Math.min(1, Math.max(0, Math.round(value * 100) / 100));
    this.volume.set(v);
    this.muted.set(v === 0);
    if (v > 0) localStorage.setItem(VOLUME_KEY, String(v));
    this.poke();
  }

  protected async toggleFullscreen(): Promise<void> {
    this.poke();
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await this.host.requestFullscreen();
    try {
      // Android Chrome: xoay ngang khi toàn màn hình. Desktop / iOS không hỗ trợ → bỏ qua.
      await (screen.orientation as ScreenOrientation & { lock(o: string): Promise<void> }).lock('landscape');
    } catch {
      /* không hỗ trợ */
    }
  }

  protected onFullscreenChange(): void {
    const fs = document.fullscreenElement === this.host;
    this.isFullscreen.set(fs);
    if (!fs) {
      try {
        screen.orientation.unlock();
      } catch {
        /* không hỗ trợ */
      }
    }
  }

  /** Chạm/click lên vùng video. Chuột: chỉ hiện điều khiển. Cảm ứng: chạm = bật/tắt điều khiển, chạm đúp = toàn màn hình. */
  protected onSurfaceTap(e: PointerEvent): void {
    this.lastPointerType = e.pointerType;
    if (e.pointerType === 'mouse') {
      this.poke();
      return;
    }
    const now = Date.now();
    if (now - this.lastTap < DOUBLE_TAP_MS) {
      this.lastTap = 0;
      void this.toggleFullscreen();
      return;
    }
    this.lastTap = now;
    if (this.controlsVisible()) {
      clearTimeout(this.hideTimer);
      this.controlsVisible.set(false);
    } else {
      this.poke();
    }
  }

  /** Double-click chuột. Bỏ qua nếu vừa chạm cảm ứng: chạm đúp đã xử lý ở onSurfaceTap, tránh bật/tắt 2 lần. */
  protected onDoubleClick(): void {
    if (this.lastPointerType === 'mouse') void this.toggleFullscreen();
  }

  protected onKey(e: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
      f: () => void this.toggleFullscreen(),
      m: () => this.toggleMute(),
      arrowup: () => this.setVolume(this.volume() + 0.1),
      arrowdown: () => this.setVolume(this.volume() - 0.1),
    };
    const action = actions[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      action();
    }
  }

  protected onVideoResize(video: HTMLVideoElement): void {
    this.resolution.emit(`${video.videoWidth}×${video.videoHeight}`);
  }
}
