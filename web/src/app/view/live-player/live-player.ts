import { Component, DestroyRef, ElementRef, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';
import { I18n } from '../../i18n/i18n.service';

const VOLUME_KEY = 'playerVolume';
const HIDE_AFTER_MS = 3000;
const DOUBLE_TAP_MS = 300;
/**
 * Tối đa 400%: tiếng share thường nhỏ hơn tiếng Discord đang call cùng lúc.
 * <video>.volume chỉ tới 1.0 → phần trên 100% phải khuếch đại bằng Web Audio (GainNode).
 */
export const MAX_VOLUME = 4;

function loadVolume(): number {
  const v = Number(localStorage.getItem(VOLUME_KEY));
  return Number.isFinite(v) && v > 0 && v <= MAX_VOLUME ? v : 1;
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
  /** Ép tắt tiếng từ bên ngoài (vd: Go Live khi người xem đang deafen). Mặc định false → /view không đổi. */
  readonly forceMute = input(false);
  /** Báo độ phân giải thật của video (đổi khi encoder hạ/nâng chất lượng). */
  readonly resolution = output<string>();

  protected readonly i = inject(I18n);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');

  // Chrome chặn autoplay CÓ TIẾNG → luôn bắt đầu muted, người xem bấm để bật.
  protected readonly muted = signal(true);
  protected readonly volume = signal(loadVolume());
  protected readonly controlsVisible = signal(true);
  protected readonly isFullscreen = signal(false);
  protected readonly maxVolume = MAX_VOLUME;
  /**
   * true = âm thanh đi qua Web Audio (GainNode, cho phép > 100%), còn <video> luôn tắt tiếng.
   * <video> vẫn phải gắn stream (dù muted): Chrome chỉ chạy được Web Audio với stream WebRTC khi stream
   * đang được một media element "tiêu thụ".
   */
  protected readonly webAudio = signal(false);

  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private lastTap = 0;
  private lastPointerType = 'mouse';
  private audioCtx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  constructor() {
    effect(() => {
      const muted = this.muted() || this.forceMute();
      const volume = this.volume();
      if (this.webAudio() && this.gain) {
        // Đổi âm lượng mượt trong 50 ms, tránh tiếng "bụp" khi kéo thanh trượt
        this.gain.gain.setTargetAtTime(muted ? 0 : volume, this.audioCtx!.currentTime, 0.05);
      } else {
        // Chưa có Web Audio (hoặc lỗi) → dùng volume của <video>, tối đa 100%
        this.video().nativeElement.volume = Math.min(1, volume);
      }
    });
    // Stream đổi (kết nối lại) → nối lại nguồn âm thanh vào GainNode
    effect(() => {
      const stream = this.stream();
      if (this.audioCtx) this.connectSource(stream);
    });
    this.poke();

    // Giữ màn hình sáng khi đang xem. Màn hình tắt → Chrome Android đẩy tab xuống nền, tab nặng (giải mã video)
    // dễ bị hệ điều hành giết → người xem thấy "tab tự đóng". Wake lock bị trình duyệt tự nhả khi tab bị ẩn,
    // nên phải xin lại mỗi lần tab hiện lại.
    void this.requestWakeLock();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void this.requestWakeLock();
    };
    document.addEventListener('visibilitychange', onVisible);

    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.hideTimer);
      void this.audioCtx?.close();
      document.removeEventListener('visibilitychange', onVisible);
      void this.wakeLock?.release();
      this.wakeLock = null;
    });
  }

  private wakeLock: WakeLockSentinel | null = null;
  /** Nút PiP chỉ hiện nếu trình duyệt hỗ trợ (Chrome máy tính và Android có). */
  protected readonly pipSupported = 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled;
  protected readonly inPip = signal(false);

  private async requestWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator) || this.wakeLock) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => (this.wakeLock = null));
    } catch {
      // Không hỗ trợ / pin yếu / chưa HTTPS → bỏ qua, chỉ là cải thiện thêm
    }
  }

  /**
   * Picture-in-Picture: video thu thành cửa sổ nổi, vẫn chạy khi người xem chuyển sang app khác (vd: Discord).
   * Cần thao tác người dùng (bấm nút) mới bật được.
   */
  protected async togglePip(): Promise<void> {
    this.poke();
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await this.video().nativeElement.requestPictureInPicture();
      }
    } catch (e) {
      console.warn('Không bật được Picture-in-Picture', e);
    }
  }

  /**
   * Tạo đồ thị Web Audio: stream → GainNode → loa. PHẢI gọi trong một thao tác của người dùng (bấm/chạm),
   * vì trình duyệt không cho AudioContext phát tiếng nếu chưa có tương tác (autoplay policy).
   */
  private ensureAudioGraph(): void {
    if (this.audioCtx) {
      void this.audioCtx.resume();
      return;
    }
    try {
      this.audioCtx = new AudioContext();
      this.gain = this.audioCtx.createGain();
      // Khuếch đại tới 400% mà vẫn RÕ. Tín hiệu số tối đa là 1.0: nhân 4 lần âm thanh vốn đã to thì sẽ vượt
      // → loa "rè" (clipping). Vì vậy xử lý theo kiểu "chuẩn hoá âm lượng":
      //  1. Compressor (8:1, ngưỡng -36 dB): ép dải động → phần nhỏ được kéo lên gần phần to.
      //  2. Make-up gain ×2: bù lại độ to bị ép mất → tiếng nhỏ nghe TO hơn thật sự.
      //  3. Limiter (20:1, ngưỡng -1 dB, phản ứng 1 ms): chặn các đỉnh còn sót, chốt chặn cuối cùng.
      // Chọn bằng ĐO (OfflineAudioContext, 3 mức nguồn nhỏ/vừa/to): so với bản 4:1 -24 dB trước đó, nguồn nhỏ
      // to hơn ~30% (RMS 0.211 → 0.275) và nguồn to hết hẳn clip (130 mẫu → 0).
      const compressor = this.audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -36;
      compressor.knee.value = 10;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;
      const makeup = this.audioCtx.createGain();
      makeup.gain.value = 2;

      const limiter = this.audioCtx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.05;

      this.gain.connect(compressor);
      compressor.connect(makeup);
      makeup.connect(limiter);
      limiter.connect(this.audioCtx.destination);
      this.limiter = limiter;
      this.connectSource(this.stream());
      void this.audioCtx.resume();
      this.webAudio.set(true);
    } catch (e) {
      console.warn('Web Audio không dùng được, giới hạn âm lượng 100%', e);
      this.audioCtx = null;
      this.gain = null;
      this.webAudio.set(false);
    }
  }

  private connectSource(stream: MediaStream | null): void {
    this.source?.disconnect();
    this.source = null;
    if (!stream || !this.audioCtx || !this.gain || !stream.getAudioTracks().length) return;
    this.source = this.audioCtx.createMediaStreamSource(stream);
    this.source.connect(this.gain);
  }

  /** Có tương tác → hiện thanh điều khiển, 3 giây không động gì thì ẩn. */
  protected poke(): void {
    this.controlsVisible.set(true);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.controlsVisible.set(false), HIDE_AFTER_MS);
  }

  protected toggleMute(): void {
    if (this.muted() && this.volume() === 0) this.setVolume(0.5);
    if (this.muted()) this.ensureAudioGraph(); // đang bật tiếng = có thao tác người dùng → tạo được AudioContext
    void this.requestWakeLock(); // xin lại trong thao tác người dùng: vài trình duyệt từ chối nếu chưa có tương tác
    this.muted.update((m) => !m);
    this.poke();
  }

  protected setVolume(value: number): void {
    const v = Math.min(MAX_VOLUME, Math.max(0, Math.round(value * 100) / 100));
    if (v > 0) this.ensureAudioGraph(); // kéo thanh âm lượng cũng là thao tác người dùng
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
