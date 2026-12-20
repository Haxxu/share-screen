import { Component, HostListener, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { isRestrictOwnAudioSupported } from '../../webrtc/capture';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';
import { Icon } from '../icon/icon';
import { QualityControls } from './quality-controls';
import { StreamService } from './stream.service';

/**
 * Hộp thoại Go Live (VOICE.md §6): bộ chọn màn hình của Chrome đã mở ngay khi bấm monitor; ở đây xem PREVIEW (chỉ mình thấy),
 * chọn chất lượng, đọc cảnh báo âm thanh (echo), rồi "Go Live". Huỷ = tắt capture ngay (thanh chia sẻ của Chrome biến mất).
 */
@Component({
  selector: 'app-go-live-dialog',
  imports: [SrcObjectDirective, QualityControls, Icon],
  host: { class: 'font-sans' },
  template: `
    <div class="fixed inset-0 z-100 flex animate-fade-in items-center justify-center bg-black/70 p-4" (click)="cancel()">
      <div class="flex max-h-full w-[min(680px,100%)] animate-pop-in flex-col gap-2 overflow-y-auto rounded-card bg-surface-700 px-6 py-5 text-text shadow-dialog" role="dialog" aria-modal="true" [attr.aria-label]="i.t('stream.goLive')" (click)="$event.stopPropagation()">
        <h2 class="m-0 flex items-center gap-2 text-xl font-bold text-strong"><app-icon name="monitor" [size]="22" class="text-brand-light" /> {{ i.t('stream.goLive') }}</h2>
        @if (s.capture(); as c) {
          <video class="max-h-75 w-full rounded-md bg-black object-contain" [appSrcObject]="c" autoplay playsinline [muted]="true"></video>
          <p class="m-0 text-[13px] text-muted">{{ i.t('share.preview') }}</p>
          <button type="button" class="btn btn-secondary self-start" (click)="s.pickScreen()">{{ i.t('stream.pickAnother') }}</button>

          <h3 class="caps mt-3 mb-0 text-soft">{{ i.t('share.quality') }}</h3>
          <app-quality-controls />

          <h3 class="caps mt-3 mb-0 text-soft">{{ i.t('stream.audio') }}</h3>
          @switch (s.audioSource()) {
            @case ('none') {
              <p class="m-0 text-[13px] text-muted" [innerHTML]="i.t('audio.none')"></p>
            }
            @case ('tab') {
              <p class="m-0 text-[13px] text-success" [innerHTML]="i.t('audio.tab')"></p>
            }
            @case ('window') {
              <p class="m-0 text-[13px] text-success" [innerHTML]="i.t('audio.window', { label: c.getAudioTracks()[0]?.label })"></p>
              @if (s.ownAudioRestricted()) {
                <p class="m-0 text-[13px] text-success">{{ i.t('stream.ownAudioRemoved') }}</p>
              }
            }
            @case ('system') {
              @if (s.ownAudioRestricted()) {
                <p class="m-0 text-[13px] text-success">{{ i.t('stream.ownAudioRemoved') }}</p>
              } @else {
                <div class="flex flex-col gap-1 rounded-md border border-warn/60 bg-warn-bg px-3 py-2 text-warn">
                  <p class="my-1 text-[13px]" [innerHTML]="i.t('stream.echoWarn')"></p>
                  <p class="my-1 text-[13px]" [innerHTML]="i.t('stream.echoFixes')"></p>
                  @if (!restrictSupported) {
                    <p class="my-1 text-[13px] text-muted">{{ i.t('stream.restrictUnsupported') }}</p>
                  }
                  <p class="my-1 text-[13px]" [innerHTML]="i.t('audio.systemTips')"></p>
                </div>
              }
            }
            @case ('unknown') {
              <p class="m-0 text-[13px] text-muted">{{ i.t('audio.unknown') }}</p>
            }
          }
          @if (s.hasAudio()) {
            <button type="button" class="btn self-start" [class]="s.sendAudio() ? 'btn-secondary' : 'btn-danger'" (click)="s.toggleAudio()">{{ s.sendAudio() ? i.t('audio.sending') : i.t('audio.off') }}</button>
          }
        } @else {
          <p class="m-0 text-muted">{{ i.t('stream.picking') }}</p>
          @if (s.captureError()) {
            <p class="m-0 text-[13px] text-danger-fg" role="alert">{{ s.captureError() }}</p>
          }
          <button type="button" class="btn self-start" (click)="s.pickScreen()">{{ i.t('share.pick') }}</button>
        }
        <div class="mt-3 flex justify-end gap-2">
          <button type="button" class="btn btn-secondary" (click)="cancel()">{{ i.t('stream.cancel') }}</button>
          <button type="button" class="btn btn-danger" [disabled]="!s.capture()" (click)="s.goLive()">{{ i.t('stream.goLiveBtn') }}</button>
        </div>
      </div>
    </div>
  `,
})
export class GoLiveDialog {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  /** Chrome này có biết restrictOwnAudio không: không biết thì hiện thêm dòng giải thích vì sao vẫn cảnh báo vọng. */
  protected readonly restrictSupported = isRestrictOwnAudioSupported();

  @HostListener('document:keydown.escape')
  protected cancel(): void {
    this.s.cancelCapture();
  }
}
