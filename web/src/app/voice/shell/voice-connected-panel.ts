import { Component, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { VoiceService } from '../voice.service';
import { StreamService } from '../stream/stream.service';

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
      <button class="ib" [class.on]="streams.live()" (click)="share()" [title]="i.t(streams.live() ? 'stream.stop' : 'voice.share')" [attr.aria-label]="i.t(streams.live() ? 'stream.stop' : 'voice.share')">🖥</button>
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
    .on { background: #ed4245; }
  `,
})
export class VoiceConnectedPanel {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);

  /** V4: đang live → dừng phát; chưa → mở hộp thoại Go Live (thay cho việc mở /share ở tab mới như V1b). */
  protected share(): void {
    if (this.streams.live()) this.streams.stop();
    else this.streams.openDialog();
  }
}
