import { Component, inject, input } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { FRAMERATES, RESOLUTIONS, bitrateFor } from '../../webrtc/capture';
import { StreamService } from './stream.service';

/**
 * Chọn chất lượng Go Live: độ phân giải × fps, Game/Chữ, codec (ẩn trong "Nâng cao").
 * Dùng chung cho hộp thoại Go Live và bảng chỉnh khi đang phát. Style .segmented lấy từ styles.css toàn cục (như trang Share).
 * Đổi độ phân giải/fps/chế độ áp ngay, không ngắt người xem; đổi codec thì khựng ~1 giây (offer lại).
 */
@Component({
  selector: 'app-quality-controls',
  template: `
    <div class="row">
      <div class="segmented">
        @for (r of resolutions; track r.id) {
          <button type="button" [class.on]="s.resolution().id === r.id" (click)="s.chooseResolution(r)">{{ r.id }}<small>{{ r.width }}×{{ r.height }}</small></button>
        }
      </div>
      <span class="muted">×</span>
      <div class="segmented">
        @for (f of framerates; track f) {
          <button type="button" [class.on]="s.fps() === f" (click)="s.chooseFps(f)">{{ f }} fps<small>{{ bitrateFor(s.resolution(), f) / 1000000 }} Mbps</small></button>
        }
      </div>
    </div>
    <div class="segmented">
      <button type="button" [class.on]="s.mode() === 'motion'" (click)="s.chooseMode('motion')">{{ i.t('share.modeGame') }}<small>{{ i.t('share.modeGameHint') }}</small></button>
      <button type="button" [class.on]="s.mode() === 'detail'" (click)="s.chooseMode('detail')">{{ i.t('share.modeText') }}<small>{{ i.t('share.modeTextHint') }}</small></button>
    </div>
    @if (s.fps() === 90) {
      <p class="muted small">{{ i.t('share.fps90') }}</p>
    }
    <details>
      <summary>{{ i.t('stream.advanced') }}</summary>
      <div class="segmented">
        @for (c of s.codecChoices; track c) {
          <button type="button" [class.on]="s.codec() === c" (click)="s.chooseCodec(c)">{{ c === 'auto' ? i.t('share.codecAuto') : c }}<small>{{ i.t('codec.' + c) }}</small></button>
        }
      </div>
      @if (live()) {
        <p class="muted small">{{ i.t('stream.codecReconnect') }}</p>
      }
    </details>
    @if (s.captureError()) {
      <p class="err small">{{ s.captureError() }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
    summary { cursor: pointer; color: #b5bac1; font-size: 13px; margin: 4px 0; }
    .err { color: #f38688; }
  `,
})
export class QualityControls {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly resolutions = RESOLUTIONS;
  protected readonly framerates = FRAMERATES;
  protected readonly bitrateFor = bitrateFor;
  /** Đang phát: hiện ghi chú "đổi codec sẽ khựng". */
  readonly live = input(false);
}
