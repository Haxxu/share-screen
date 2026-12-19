import { Component, DestroyRef, computed, effect, inject, input } from '@angular/core';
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
 * Khung Discord: lưới 3 cột (rail | sidebar | stage). SignalingService và VoiceService provide ở cấp component:
 * rời /app thì đóng WebSocket, tắt mic, đóng mọi peer.
 */
@Component({
  selector: 'app-shell',
  providers: [SignalingService, VoiceService, StreamService],
  imports: [ServerRail, ChannelSidebar, VoiceStage, UserPanel, VoiceConnectedPanel, GoLiveDialog],
  template: `
    <app-server-rail [servers]="voice.servers()" [activeId]="server()?.id" (select)="selectServer($event)" />
    <app-channel-sidebar [server]="server()" (select)="voice.join($event)">
      <app-voice-connected-panel />
      <app-user-panel />
    </app-channel-sidebar>
    <div class="main">
      @if (signaling.state() === 'reconnecting' || signaling.state() === 'gave-up') {
        <div class="banner">{{ i.t('voice.conn.reconnecting') }}</div>
      }
      <app-voice-stage />
    </div>
    @if (streams.dialogOpen()) {
      <app-go-live-dialog />
    }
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
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Từ URL /app/:serverId (withComponentInputBinding). */
  readonly serverId = input<string>();

  protected readonly server = computed(() => this.voice.servers().find((s) => s.id === this.serverId()) ?? this.voice.servers()[0]);

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => this.onMessage(m));
    this.signaling.start();
    effect(() => {
      if (this.signaling.closeCode() === CLOSE_SESSION_EXPIRED) void this.toLogin();
    });
    // Rời trang: báo server + tắt mic TRƯỚC khi SignalingService đóng socket.
    inject(DestroyRef).onDestroy(() => this.voice.leave());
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
