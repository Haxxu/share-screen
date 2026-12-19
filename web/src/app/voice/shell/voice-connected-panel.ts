import { Component, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { VoiceService } from '../voice.service';

/** Chỉ hiện khi đang ở trong kênh: trạng thái nối, tên kênh, ping, Chia sẻ màn hình, Ngắt kết nối. */
@Component({
  selector: 'app-voice-connected-panel',
  host: { '[hidden]': '!voice.channelId()' },
  template: `
    @if (voice.channelId(); as _id) {
      <div class="info">
        <div class="state" [class.warn]="voice.phase() !== 'joined'">● {{ i.t(voice.phase() === 'joined' ? 'voice.connected' : 'voice.connecting') }}</div>
        <div class="sub">{{ voice.channelName() }}@if (voice.pingMs() != null) { · {{ voice.pingMs() }} ms }</div>
      </div>
      <button class="ib" (click)="share()" [title]="i.t('voice.share')" [attr.aria-label]="i.t('voice.share')">🖥</button>
      <button class="ib end" (click)="voice.leave()" [title]="i.t('voice.disconnect')" [attr.aria-label]="i.t('voice.disconnect')">📞</button>
    }
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 4px; padding: 8px; background: #232428; border-bottom: 1px solid #1e1f22; }
    :host([hidden]) { display: none; }
    .info { flex: 1; min-width: 0; }
    .state { color: #23a559; font-size: 13px; font-weight: 700; }
    .state.warn { color: #f0b232; }
    .sub { font-size: 12px; color: #949ba4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ib { width: 32px; height: 32px; padding: 0; background: transparent; font-size: 17px; }
    .ib:hover { background: #35373c; }
    .end:hover { background: #ed4245; }
  `,
})
export class VoiceConnectedPanel {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);

  /** V1b: mở trang Share cũ ở tab mới. V4 sẽ thay bằng Go Live ngay trong kênh. */
  protected share(): void {
    window.open('/share', '_blank', 'noopener');
  }
}
