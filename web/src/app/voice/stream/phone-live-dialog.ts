import { Component, HostListener, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
import { PhoneQualityControls } from './phone-quality';
import { StreamService } from './stream.service';

/**
 * Go Live từ điện thoại (AD16): chọn chất lượng, đọc cảnh báo riêng tư, Bắt đầu → app hiện hộp thoại quay màn hình
 * của hệ thống. Không có xem trước: chụp chính màn hình đang hiện hộp thoại này thì chẳng để làm gì.
 */
@Component({
  selector: 'app-phone-live-dialog',
  imports: [Icon, PhoneQualityControls],
  host: { class: 'font-sans' },
  template: `
    <div class="fixed inset-0 z-100 flex animate-fade-in items-center justify-center bg-black/70 phone:items-end" (click)="cancel()">
      <div class="flex max-h-[92dvh] w-[min(520px,100%)] animate-pop-in flex-col gap-3 overflow-y-auto rounded-card bg-surface-700 p-4 text-text shadow-dialog phone:w-full phone:animate-sheet-up phone:rounded-t-sheet phone:rounded-b-none phone:pb-[calc(1rem+env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" [attr.aria-label]="i.t('stream.phone.title')" (click)="$event.stopPropagation()">
        <h2 class="m-0 flex items-center gap-2 text-lg font-bold text-strong"><app-icon name="monitor" [size]="22" class="text-brand-light" /> {{ i.t('stream.phone.title') }}</h2>
        <app-phone-quality />
        <p class="m-0 rounded-md border border-warn/60 bg-warn-bg px-3 py-2 text-[13px] text-warn">{{ i.t('stream.phone.privacy') }}</p>
        <p class="m-0 text-[13px] text-muted">{{ i.t('stream.phone.noAudio') }}</p>
        @if (s.nativeState() === 'starting') {
          <p class="m-0 text-[13px] text-soft" role="status">{{ i.t('stream.phone.waiting') }}</p>
        }
        @if (s.nativeError()) {
          <p class="m-0 text-[13px] text-danger-fg" role="alert">{{ s.nativeError() }}</p>
        }
        <div class="flex justify-end gap-2">
          <button type="button" class="btn btn-secondary min-h-11" (click)="cancel()">{{ i.t('stream.cancel') }}</button>
          <button type="button" class="btn btn-danger min-h-11" [disabled]="s.nativeState() !== 'idle'" (click)="s.startNative()">{{ i.t('stream.phone.start') }}</button>
        </div>
      </div>
    </div>
  `,
})
export class PhoneLiveDialog {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);

  @HostListener('document:keydown.escape')
  protected cancel(): void {
    this.s.cancelCapture();
  }
}
