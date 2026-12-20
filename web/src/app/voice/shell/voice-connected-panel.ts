import { Component, effect, inject, signal, untracked } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { VoiceService } from '../voice.service';
import { StreamService } from '../stream/stream.service';
import { PeerStatsPanel } from './peer-stats-panel';

/** Chỉ hiện khi đang ở trong kênh: trạng thái nối, tên kênh, ping, Chia sẻ màn hình, Ngắt kết nối. */
@Component({
  selector: 'app-voice-connected-panel',
  imports: [PeerStatsPanel],
  host: { '[hidden]': '!voice.channelId()' },
  template: `
    @if (voice.channelId(); as _id) {
      <div class="info">
        <div class="state" [class.warn]="voice.phase() !== 'joined'">● {{ i.t(voice.phase() === 'joined' ? 'voice.connected' : 'voice.connecting') }}</div>
        <div class="sub">{{ voice.channelName() }}@if (voice.pingMs() != null) { · <button type="button" class="ping" (click)="statsOpen.set(!statsOpen())" [title]="i.t('pstats.open')">{{ voice.pingMs() }} ms</button> }</div>
      </div>
      @if (statsOpen()) {
        <!-- Nền tối chỉ hiện trên điện thoại (bottom sheet): bấm ra ngoài để đóng -->
        <div class="backdrop" (click)="statsOpen.set(false)"></div>
        <app-peer-stats-panel class="pop" (closed)="statsOpen.set(false)" />
      }
      <!-- Go Live chỉ có trên máy tính: điện thoại không có getDisplayMedia nên ẩn nút thay vì để bấm rồi báo lỗi -->
      @if (canShare) {
        <button class="ib" [class.on]="streams.live()" (click)="share()" [title]="i.t(streams.live() ? 'stream.stop' : 'voice.share')" [attr.aria-label]="i.t(streams.live() ? 'stream.stop' : 'voice.share')">🖥</button>
      }
      <button class="ib end" (click)="voice.leave()" [title]="i.t('voice.disconnect')" [attr.aria-label]="i.t('voice.disconnect')">📞</button>
    }
  `,
  styles: `
    :host { position: relative; display: flex; align-items: center; gap: 4px; padding: 8px; background: #232428; border-bottom: 1px solid #1e1f22; }
    .ping { background: transparent; padding: 0; font-size: 12px; color: inherit; text-decoration: underline dotted; cursor: pointer; }
    .ping:hover { color: #dbdee1; }
    /* Mở LÊN trên: panel này nằm sát đáy màn hình */
    .pop { position: absolute; left: 8px; bottom: 100%; margin-bottom: 4px; z-index: 30; }
    .backdrop { display: none; }
    :host([hidden]) { display: none; }
    .info { flex: 1; min-width: 0; }
    .state { color: #23a559; font-size: 13px; font-weight: 700; }
    .state.warn { color: #f0b232; }
    .sub { font-size: 12px; color: #949ba4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib { width: 32px; height: 32px; padding: 0; background: transparent; font-size: 17px; }
    .ib:hover { background: #35373c; }
    .end:hover { background: #ed4245; }
    .on { background: #ed4245; }
    /* Điện thoại: nút >= 44 px; bảng thông số thành bottom sheet cố định ở đáy màn hình (host không có transform nên fixed theo viewport) */
    @media (max-width: 700px) {
      .ib { width: 44px; height: 44px; }
      .ping { min-height: 44px; padding: 0 4px; }
      .backdrop { display: block; position: fixed; inset: 0; z-index: 90; background: rgba(0, 0, 0, 0.6); }
      .pop { position: fixed; left: 0; right: 0; bottom: 0; margin: 0; z-index: 91; }
    }
  `,
})
export class VoiceConnectedPanel {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);
  protected readonly statsOpen = signal(false);
  protected readonly canShare = !!navigator.mediaDevices?.getDisplayMedia;

  constructor() {
    // Rời kênh thì đóng panel (vòng đo dừng theo vì component bị huỷ).
    effect(() => {
      if (!this.voice.channelId()) untracked(() => this.statsOpen.set(false));
    });
  }

  /** V4: đang live → dừng phát; chưa → mở hộp thoại Go Live (thay cho việc mở /share ở tab mới như V1b). */
  protected share(): void {
    if (this.streams.live()) this.streams.stop();
    else this.streams.openDialog();
  }
}
