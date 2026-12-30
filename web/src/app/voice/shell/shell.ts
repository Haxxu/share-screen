import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { ServerMessage, SignalingService } from '../../webrtc/signaling.service';
import { CLOSE_SESSION_EXPIRED } from '../voice-protocol';
import { LogoutService } from '../logout.service';
import { VoiceService } from '../voice.service';
import { GoLiveDialog } from '../stream/go-live-dialog';
import { PhoneLiveDialog } from '../stream/phone-live-dialog';
import { StreamService } from '../stream/stream.service';
import { ChannelSidebar } from './channel-sidebar';
import { ServerRail } from './server-rail';
import { AudioSettingsService } from '../audio-settings.service';
import { TalkButton } from './talk-button';
import { UserPanel } from './user-panel';
import { VoiceConnectedPanel } from './voice-connected-panel';
import { VoiceStage } from './voice-stage';

/** Cầu nối do app Android gắn vào trang (docs/ANDROID.md AD5). Trình duyệt thường không có. */
declare global {
  interface Window {
    AndroidCall?: { postMessage(message: string): void };
  }
}

/**
 * Khung Discord: lưới 3 cột (rail | sidebar | stage); điện thoại (≤ 700 px) chỉ hiện 1 trong 2 màn hình (channels | stage). SignalingService và VoiceService provide ở cấp component:
 * rời /app thì đóng WebSocket, tắt mic, đóng mọi peer.
 */
@Component({
  selector: 'app-shell',
  providers: [SignalingService, VoiceService, StreamService, LogoutService],
  imports: [ServerRail, ChannelSidebar, VoiceStage, UserPanel, VoiceConnectedPanel, GoLiveDialog, PhoneLiveDialog, TalkButton],
  template: `
    <app-server-rail class="col-start-1 row-span-2 row-start-1 phone:row-span-1" [class]="view() === 'stage' ? 'phone:hidden' : ''" [servers]="voice.servers()" [activeId]="server()?.id" (select)="selectServer($event)" />
    <app-channel-sidebar class="col-start-2 row-start-1" [class]="view() === 'stage' ? 'phone:hidden' : ''" [server]="server()" (select)="voice.join($event)" />
    <div class="col-start-3 row-span-2 row-start-1 flex min-h-0 min-w-0 flex-col phone:col-span-2 phone:col-start-1 phone:row-span-1" [class]="view() === 'channels' ? 'phone:hidden' : ''">
      @if (signaling.state() === 'reconnecting' || signaling.state() === 'gave-up') {
        <div class="bg-warn-bg px-3 py-1.5 text-center text-[13px] text-warn" role="status">{{ i.t('voice.conn.reconnecting') }}</div>
      }
      <app-voice-stage class="flex-1" (back)="view.set('channels')" />
    </div>
    <!-- Đáy: trên desktop nằm dưới sidebar (cột 2); trên điện thoại là thanh cố định ở đáy của cả hai màn hình -->
    <div class="col-start-2 row-start-2 flex flex-col bg-surface-900 phone:col-span-2 phone:col-start-1 phone:pb-[env(safe-area-inset-bottom)]">
      @if (touch && voice.channelId() && audio.settings().pushToTalk) {
        <app-talk-button />
      }
      <app-voice-connected-panel />
      <app-user-panel />
    </div>
    @if (streams.dialogOpen()) {
      @if (streams.nativeAvailable()) {
        <app-phone-live-dialog />
      } @else {
        <app-go-live-dialog />
      }
    }
  `,
  // Desktop: rail | sidebar | stage, hàng 2 là dock dưới sidebar. Điện thoại (≤ 700 px): hai màn hình channels | stage (xem `view`), dock chiếm cả hàng đáy.
  host: { class: 'grid h-dvh grid-cols-[72px_240px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-surface-700 font-sans text-text phone:grid-cols-[64px_minmax(0,1fr)]' },
})
export class Shell {
  protected readonly i = inject(I18n);
  protected readonly signaling = inject(SignalingService);
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);
  protected readonly audio = inject(AudioSettingsService);
  protected readonly touch = matchMedia('(pointer: coarse)').matches;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Từ URL /app/:serverId (withComponentInputBinding). */
  readonly serverId = input<string>();

  /** Điện thoại: màn nào đang hiện. Desktop bỏ qua (CSS chỉ dùng class này trong media query ≤ 700 px). */
  protected readonly view = signal<'channels' | 'stage'>('channels');
  private wakeLock: WakeLockSentinel | null = null;

  protected readonly server = computed(() => this.voice.servers().find((s) => s.id === this.serverId()) ?? this.voice.servers()[0]);

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => this.onMessage(m));
    this.signaling.start();
    effect(() => {
      if (this.signaling.closeCode() === CLOSE_SESSION_EXPIRED) void this.toLogin();
    });
    // Rời trang: báo server + tắt mic TRƯỚC khi SignalingService đóng socket.
    inject(DestroyRef).onDestroy(() => this.voice.leave());
    // Vào kênh (hoặc bị "replaced" cần bấm Dùng ở đây) thì sang stage; rời kênh thì về danh sách kênh.
    // Chỉ theo dõi channelId/replaced: ← về channels khi vẫn đang gọi sẽ không bị kéo ngược lại mỗi lần phase đổi.
    const replaced = computed(() => this.voice.phase() === 'replaced');
    effect(() => {
      const inCall = !!this.voice.channelId() || replaced();
      untracked(() => this.view.set(inCall ? 'stage' : 'channels'));
    });
    this.setupWakeLock();
    this.reportCallToApp();
  }

  /**
   * App Android chỉ chạy foreground service (giữ mic ở nền) khi đang gọi, nên trang báo vào/rời kênh.
   * Lần chạy đầu gửi active=false lúc trang vừa mở (chưa thể đang gọi): app nhờ đó biết server này có gửi tin.
   * computed boolean: đổi kênh giữa chừng không gửi lại.
   */
  private reportCallToApp(): void {
    const app = window.AndroidCall;
    if (!app) return;
    const send = (active: boolean) => app.postMessage(JSON.stringify({ type: 'call', active }));
    const inCall = computed(() => !!this.voice.channelId());
    effect(() => send(inCall()));
    inject(DestroyRef).onDestroy(() => send(false));
  }


  /**
   * Giữ màn hình sáng khi đang trong cuộc gọi trên máy cảm ứng (điện thoại tắt màn hình là mic/âm thanh bị hệ điều hành cắt).
   * Wake lock tự nhả khi tab bị ẩn nên phải xin lại lúc visible. Không hỗ trợ thì im lặng bỏ qua (cùng cách với live-player).
   */
  private setupWakeLock(): void {
    if (!('wakeLock' in navigator) || !matchMedia('(pointer: coarse)').matches) return;
    const want = () => !!this.voice.channelId();
    const acquire = async () => {
      if (!want() || this.wakeLock || document.visibilityState !== 'visible') return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        this.wakeLock = lock;
        lock.addEventListener('release', () => { if (this.wakeLock === lock) this.wakeLock = null; });
        if (!want()) this.releaseWakeLock(); // đã rời kênh trong lúc chờ
      } catch {
        // pin yếu / không được phép: chỉ là cải thiện thêm
      }
    };
    effect(() => {
      if (this.voice.channelId()) void acquire();
      else this.releaseWakeLock();
    });
    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      this.releaseWakeLock();
    });
  }

  private releaseWakeLock(): void {
    void this.wakeLock?.release();
    this.wakeLock = null;
  }

  protected selectServer(id: string): void {
    // Đổi server chỉ đổi cột kênh đang xem; cuộc gọi đang diễn ra không bị ngắt.
    void this.router.navigate(['/app', id]);
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === 'error' && m.code === 'AUTH_REQUIRED') void this.toLogin();
  }

  /** Phiên hết hạn/tài khoản bị xoá: xoá trạng thái cục bộ rồi về /login (quay lại trang này sau khi đăng nhập). */
  private async toLogin(): Promise<void> {
    this.voice.leave();
    this.auth.user.set(null);
    await this.router.navigate(['/login'], { queryParams: { next: this.router.url } });
  }
}
