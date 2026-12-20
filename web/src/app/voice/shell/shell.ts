import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { ServerMessage, SignalingService } from '../../webrtc/signaling.service';
import { CLOSE_SESSION_EXPIRED } from '../voice-protocol';
import { VoiceService } from '../voice.service';
import { GoLiveDialog } from '../stream/go-live-dialog';
import { StreamService } from '../stream/stream.service';
import { ChannelSidebar } from './channel-sidebar';
import { ServerRail } from './server-rail';
import { UserPanel } from './user-panel';
import { VoiceConnectedPanel } from './voice-connected-panel';
import { VoiceStage } from './voice-stage';

/**
 * Khung Discord: lưới 3 cột (rail | sidebar | stage); điện thoại (≤ 700 px) chỉ hiện 1 trong 2 màn hình (channels | stage). SignalingService và VoiceService provide ở cấp component:
 * rời /app thì đóng WebSocket, tắt mic, đóng mọi peer.
 */
@Component({
  selector: 'app-shell',
  providers: [SignalingService, VoiceService, StreamService],
  imports: [ServerRail, ChannelSidebar, VoiceStage, UserPanel, VoiceConnectedPanel, GoLiveDialog],
  template: `
    <app-server-rail [servers]="voice.servers()" [activeId]="server()?.id" (select)="selectServer($event)" />
    <app-channel-sidebar [server]="server()" (select)="voice.join($event)" />
    <div class="main">
      @if (signaling.state() === 'reconnecting' || signaling.state() === 'gave-up') {
        <div class="banner">{{ i.t('voice.conn.reconnecting') }}</div>
      }
      <app-voice-stage (back)="view.set('channels')" />
    </div>
    <!-- Đáy: trên desktop nằm dưới sidebar (cột 2); trên điện thoại là thanh cố định ở đáy của cả hai màn hình -->
    <div class="dock">
      <app-voice-connected-panel />
      <app-user-panel />
    </div>
    @if (streams.dialogOpen()) {
      <app-go-live-dialog />
    }
  `,
  styles: `
    /* Desktop: rail | sidebar | stage; hàng 2 là dock dưới sidebar (giống hệt trước đây, chỉ chuyển panel ra khỏi sidebar). */
    :host { display: grid; grid-template-columns: 72px 240px 1fr; grid-template-rows: minmax(0, 1fr) auto; height: 100vh; height: 100dvh; overflow: hidden; background: #313338; }
    app-server-rail { grid-column: 1; grid-row: 1 / 3; }
    app-channel-sidebar { grid-column: 2; grid-row: 1; }
    .dock { grid-column: 2; grid-row: 2; display: flex; flex-direction: column; background: #232428; }
    .main { grid-column: 3; grid-row: 1 / 3; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .main app-voice-stage { flex: 1; }
    .banner { background: #5c4410; color: #f0b232; padding: 6px 12px; font-size: 13px; text-align: center; }

    /* Điện thoại: hai màn hình, chọn bằng class view-channels / view-stage trên host. */
    @media (max-width: 700px) {
      :host { grid-template-columns: 64px minmax(0, 1fr); }
      .dock { grid-column: 1 / 3; padding-bottom: env(safe-area-inset-bottom); }
      app-server-rail { grid-row: 1; }
      .main { grid-column: 1 / 3; grid-row: 1; }
      :host(.view-channels) .main { display: none; }
      :host(.view-stage) app-server-rail, :host(.view-stage) app-channel-sidebar { display: none; }
    }
  `,
  host: { '[class.view-channels]': "view() === 'channels'", '[class.view-stage]': "view() === 'stage'" },
})
export class Shell {
  protected readonly i = inject(I18n);
  protected readonly signaling = inject(SignalingService);
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);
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
