import { Component, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { PHONE_QUALITIES, StreamService } from './stream.service';

/** AD17: chất lượng phát từ điện thoại + Game/Chữ. Dùng ở hộp thoại Go Live và thẻ "đang chia sẻ". */
@Component({
  selector: 'app-phone-quality',
  host: { class: 'flex w-full flex-col gap-1.5' },
  template: `
    <div class="grid grid-cols-3 gap-1.5">
      @for (q of qualities; track q.id) {
        <button type="button" class="btn min-h-11 px-1" [class]="s.phoneQuality().id === q.id ? '' : 'btn-secondary'" [attr.aria-pressed]="s.phoneQuality().id === q.id" (click)="s.choosePhoneQuality(q)">{{ q.id }}</button>
      }
    </div>
    <div class="grid grid-cols-2 gap-1.5">
      <button type="button" class="btn min-h-11 px-1" [class]="s.mode() === 'detail' ? '' : 'btn-secondary'" [attr.aria-pressed]="s.mode() === 'detail'" (click)="s.chooseMode('detail')">{{ i.t('share.modeText') }}</button>
      <button type="button" class="btn min-h-11 px-1" [class]="s.mode() === 'motion' ? '' : 'btn-secondary'" [attr.aria-pressed]="s.mode() === 'motion'" (click)="s.chooseMode('motion')">{{ i.t('share.modeGame') }}</button>
    </div>
  `,
})
export class PhoneQualityControls {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly qualities = PHONE_QUALITIES;
}
