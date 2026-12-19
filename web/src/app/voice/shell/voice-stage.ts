import { Component, inject, input } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { VoiceChannelInfo } from '../voice-protocol';

/** Vùng chính. V1a chỉ là placeholder: tên kênh + câu trống. Lưới avatar lớn làm ở V1b. */
@Component({
  selector: 'app-voice-stage',
  template: `
    <header>
      @if (channel(); as c) {
        <span class="ico">🔊</span> {{ c.name }}
      }
    </header>
    <div class="body">
      <p class="muted">{{ i.t(channel() ? 'voice.stage.empty' : 'voice.stage.pick') }}</p>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: #313338; min-width: 0; min-height: 0; }
    header { padding: 14px 16px; font-weight: 700; border-bottom: 1px solid #1e1f22; min-height: 49px; }
    .body { flex: 1; display: flex; align-items: center; justify-content: center; padding: 16px; text-align: center; }
  `,
})
export class VoiceStage {
  protected readonly i = inject(I18n);
  readonly channel = input<VoiceChannelInfo>();
}
