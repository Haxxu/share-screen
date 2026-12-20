import { Component, HostListener, inject } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { isRestrictOwnAudioSupported } from '../../webrtc/capture';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';
import { QualityControls } from './quality-controls';
import { StreamService } from './stream.service';

/**
 * Hộp thoại Go Live (VOICE.md §6): bộ chọn màn hình của Chrome đã mở ngay khi bấm 🖥; ở đây xem PREVIEW (chỉ mình thấy),
 * chọn chất lượng, đọc cảnh báo âm thanh (echo), rồi "Go Live". Huỷ = tắt capture ngay (thanh chia sẻ của Chrome biến mất).
 */
@Component({
  selector: 'app-go-live-dialog',
  imports: [SrcObjectDirective, QualityControls],
  template: `
    <div class="overlay" (click)="cancel()">
      <div class="dlg" role="dialog" aria-modal="true" [attr.aria-label]="i.t('stream.goLive')" (click)="$event.stopPropagation()">
        <h2>{{ i.t('stream.goLive') }}</h2>
        @if (s.capture(); as c) {
          <video class="preview" [appSrcObject]="c" autoplay playsinline [muted]="true"></video>
          <p class="muted small">{{ i.t('share.preview') }}</p>
          <button type="button" class="alt" (click)="s.pickScreen()">{{ i.t('stream.pickAnother') }}</button>

          <h3>{{ i.t('share.quality') }}</h3>
          <app-quality-controls />

          <h3>{{ i.t('stream.audio') }}</h3>
          @switch (s.audioSource()) {
            @case ('none') {
              <p class="muted small" [innerHTML]="i.t('audio.none')"></p>
            }
            @case ('tab') {
              <p class="ok small" [innerHTML]="i.t('audio.tab')"></p>
            }
            @case ('window') {
              <p class="ok small" [innerHTML]="i.t('audio.window', { label: c.getAudioTracks()[0]?.label })"></p>
              @if (s.ownAudioRestricted()) {
                <p class="ok small">{{ i.t('stream.ownAudioRemoved') }}</p>
              }
            }
            @case ('system') {
              @if (s.ownAudioRestricted()) {
                <p class="ok small">{{ i.t('stream.ownAudioRemoved') }}</p>
              } @else {
                <div class="warn-banner">
                  <p class="small" [innerHTML]="i.t('stream.echoWarn')"></p>
                  <p class="small" [innerHTML]="i.t('stream.echoFixes')"></p>
                  @if (!restrictSupported) {
                    <p class="small muted">{{ i.t('stream.restrictUnsupported') }}</p>
                  }
                  <p class="small" [innerHTML]="i.t('audio.systemTips')"></p>
                </div>
              }
            }
            @case ('unknown') {
              <p class="muted small">{{ i.t('audio.unknown') }}</p>
            }
          }
          @if (s.hasAudio()) {
            <button type="button" [class.danger]="!s.sendAudio()" (click)="s.toggleAudio()">{{ s.sendAudio() ? i.t('audio.sending') : i.t('audio.off') }}</button>
          }
        } @else {
          <p class="muted">{{ i.t('stream.picking') }}</p>
          @if (s.captureError()) {
            <p class="err small">{{ s.captureError() }}</p>
          }
          <button type="button" (click)="s.pickScreen()">{{ i.t('share.pick') }}</button>
        }
        <div class="actions">
          <button type="button" class="alt" (click)="cancel()">{{ i.t('stream.cancel') }}</button>
          <button type="button" class="live" [disabled]="!s.capture()" (click)="s.goLive()">{{ i.t('stream.goLiveBtn') }}</button>
        </div>
      </div>
    </div>
  `,
  styles: `
    .overlay { position: fixed; inset: 0; z-index: 100; background: rgba(0, 0, 0, 0.7); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .dlg { width: min(680px, 100%); max-height: 100%; overflow-y: auto; background: #313338; border-radius: 8px; padding: 20px 24px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); }
    h2 { margin: 0; font-size: 20px; }
    h3 { margin: 12px 0 0; font-size: 12px; text-transform: uppercase; color: #b5bac1; }
    .preview { width: 100%; max-height: 300px; background: #000; border-radius: 6px; object-fit: contain; }
    .alt { background: #404249; align-self: flex-start; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    .actions .alt { align-self: auto; }
    .live { background: #ed4245; }
    .err { color: #f38688; }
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
