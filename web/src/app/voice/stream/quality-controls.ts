import { Component, inject, input } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { FRAMERATES, RESOLUTIONS, bitrateFor } from '../../webrtc/capture';
import { StreamService } from './stream.service';

/**
 * Chọn chất lượng Go Live: độ phân giải × fps, Game/Chữ, codec (ẩn trong "Nâng cao").
 * Dùng chung cho hộp thoại Go Live và bảng chỉnh khi đang phát. Nút segmented dùng class Tailwind từ seg().
 * Đổi độ phân giải/fps/chế độ áp ngay, không ngắt người xem; đổi codec thì khựng ~1 giây (offer lại).
 */
@Component({
  selector: 'app-quality-controls',
  host: { class: 'block' },
  template: `
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div class="my-1.5 flex flex-wrap gap-1.5">
        @for (r of resolutions; track r.id) {
          <button type="button" [class]="seg(s.resolution().id === r.id)" [attr.aria-pressed]="s.resolution().id === r.id" (click)="s.chooseResolution(r)">{{ r.id }}<small class="text-[11px] font-normal text-muted">{{ r.width }}×{{ r.height }}</small></button>
        }
      </div>
      <span class="text-muted">×</span>
      <div class="my-1.5 flex flex-wrap gap-1.5">
        @for (f of framerates; track f) {
          <button type="button" [class]="seg(s.fps() === f)" [attr.aria-pressed]="s.fps() === f" (click)="s.chooseFps(f)">{{ f }} fps<small class="text-[11px] font-normal text-muted">{{ bitrateFor(s.resolution(), f) / 1000000 }} Mbps</small></button>
        }
      </div>
    </div>
    <div class="my-1.5 flex flex-wrap gap-1.5">
      <button type="button" [class]="seg(s.mode() === 'motion')" [attr.aria-pressed]="s.mode() === 'motion'" (click)="s.chooseMode('motion')">{{ i.t('share.modeGame') }}<small class="text-[11px] font-normal text-muted">{{ i.t('share.modeGameHint') }}</small></button>
      <button type="button" [class]="seg(s.mode() === 'detail')" [attr.aria-pressed]="s.mode() === 'detail'" (click)="s.chooseMode('detail')">{{ i.t('share.modeText') }}<small class="text-[11px] font-normal text-muted">{{ i.t('share.modeTextHint') }}</small></button>
    </div>
    @if (s.fps() === 90) {
      <p class="my-1 text-[13px] text-muted">{{ i.t('share.fps90') }}</p>
    }
    <details>
      <summary class="focus-ring my-1 cursor-pointer rounded-sm text-[13px] text-soft hover:text-strong">{{ i.t('stream.advanced') }}</summary>
      <div class="my-1.5 flex flex-wrap gap-1.5">
        @for (c of s.codecChoices; track c) {
          <button type="button" [class]="seg(s.codec() === c)" [attr.aria-pressed]="s.codec() === c" (click)="s.chooseCodec(c)">{{ c === 'auto' ? i.t('share.codecAuto') : c }}<small class="text-[11px] font-normal text-muted">{{ i.t('codec.' + c) }}</small></button>
        }
      </div>
      @if (live()) {
        <p class="my-1 text-[13px] text-muted">{{ i.t('stream.codecReconnect') }}</p>
      }
    </details>
    @if (s.captureError()) {
      <p class="my-1 text-[13px] text-danger-fg" role="alert">{{ s.captureError() }}</p>
    }
  `,
})
export class QualityControls {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly resolutions = RESOLUTIONS;
  protected readonly framerates = FRAMERATES;
  protected readonly bitrateFor = bitrateFor;
  /** Nút chọn dạng "segmented" (chuỗi đầy đủ để Tailwind quét được): đang chọn thì viền + nền thương hiệu. */
  protected seg(on: boolean): string {
    return on
      ? 'flex cursor-pointer flex-col items-start gap-0.5 rounded-md border border-brand bg-brand/20 px-3 py-1.5 text-left text-sm font-semibold text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-light phone:min-h-11'
      : 'flex cursor-pointer flex-col items-start gap-0.5 rounded-md border border-surface-400 bg-surface-800 px-3 py-1.5 text-left text-sm font-semibold text-text transition-colors duration-150 hover:bg-surface-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-light phone:min-h-11';
  }

  /** Đang phát: hiện ghi chú "đổi codec sẽ khựng". */
  readonly live = input(false);
}
