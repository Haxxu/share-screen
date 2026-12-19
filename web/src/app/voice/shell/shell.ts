import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { ServerMessage, SignalingService } from '../../webrtc/signaling.service';
import { CLOSE_SESSION_EXPIRED, VoiceServerInfo } from '../voice-protocol';
import { ChannelSidebar } from './channel-sidebar';
import { ServerRail } from './server-rail';
import { UserPanel } from './user-panel';
import { VoiceStage } from './voice-stage';

/**
 * Khung Discord: lưới 3 cột (rail | sidebar | stage). SignalingService provide ở cấp component:
 * rời /app thì đóng WebSocket. V1a chỉ lấy danh sách server/kênh; chưa có âm thanh (V1b).
 */
@Component({
  selector: 'app-shell',
  providers: [SignalingService],
  imports: [ServerRail, ChannelSidebar, VoiceStage, UserPanel],
  template: `
    <app-server-rail [servers]="servers()" [activeId]="server()?.id" (select)="selectServer($event)" />
    <app-channel-sidebar [server]="server()" [channelId]="channelId()" (select)="channelId.set($event)">
      <app-user-panel />
    </app-channel-sidebar>
    <div class="main">
      @if (signaling.state() === 'reconnecting' || signaling.state() === 'gave-up') {
        <div class="banner">{{ i.t('voice.conn.reconnecting') }}</div>
      }
      <app-voice-stage [channel]="channel()" />
    </div>
  `,
  styles: `
    :host { display: grid; grid-template-columns: 72px 240px 1fr; height: 100vh; overflow: hidden; background: #313338; }
    .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .main app-voice-stage { flex: 1; }
    .banner { background: #5c4410; color: #f0b232; padding: 6px 12px; font-size: 13px; text-align: center; }
    @media (max-width: 700px) { :host { grid-template-columns: 56px 1fr; } .main { display: none; } }
  `,
})
export class Shell {
  protected readonly i = inject(I18n);
  protected readonly signaling = inject(SignalingService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Từ URL /app/:serverId (withComponentInputBinding). */
  readonly serverId = input<string>();
  protected readonly servers = signal<VoiceServerInfo[]>([]);
  protected readonly channelId = signal<string | null>(null);

  protected readonly server = computed(() => this.servers().find((s) => s.id === this.serverId()) ?? this.servers()[0]);
  private readonly activeServerId = computed(() => this.server()?.id);
  protected readonly channel = computed(() => this.server()?.channels.find((c) => c.id === this.channelId()));

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => this.onMessage(m));
    // Mỗi lần (nối lại) mở được socket phải hỏi lại: server không nhớ socket mới đã đăng ký nhận cập nhật.
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(() => this.signaling.send({ type: 'voice-servers' }));
    this.signaling.start();
    effect(() => {
      if (this.signaling.closeCode() === CLOSE_SESSION_EXPIRED) void this.toLogin();
    });
    // Đổi server thì bỏ chọn kênh (kênh thuộc server khác).
    effect(() => {
      this.activeServerId(); // computed so sánh theo id: cập nhật danh sách thành viên KHÔNG bỏ chọn kênh
      this.channelId.set(null);
    });
  }

  protected selectServer(id: string): void {
    void this.router.navigate(['/app', id]);
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === 'voice-servers') {
      this.servers.set(m.servers);
    } else if (m.type === 'error' && m.code === 'AUTH_REQUIRED') {
      void this.toLogin();
    }
  }

  /** Phiên hết hạn/tài khoản bị xoá: xoá trạng thái cục bộ rồi về /login (quay lại trang này sau khi đăng nhập). */
  private async toLogin(): Promise<void> {
    this.auth.user.set(null);
    await this.router.navigate(['/login'], { queryParams: { next: this.router.url } });
  }
}
