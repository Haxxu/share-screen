import { Component, inject, input, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';
import { RosterEntry, VoiceService } from '../voice.service';
import { QualityControls } from './quality-controls';
import { StreamService } from './stream.service';

/**
 * Phần "đang live" trong ô thành viên (ô rộng hơn): nhãn LIVE đỏ, 👁 số người xem, nút Xem stream.
 * Với CHÍNH MÌNH: "Bạn đang live", preview nhỏ, tên người xem + trạng thái, chỉnh chất lượng, Dừng phát.
 * Avatar/tên/chỉnh âm lượng giọng vẫn do ô cha (VoiceStage) vẽ; mọi cú bấm ở đây chặn nổi bọt để không bật popover âm lượng.
 */
@Component({
  selector: 'app-stream-tile',
  imports: [SrcObjectDirective, QualityControls],
  template: `
    <div class="badges" (click)="$event.stopPropagation()">
      <span class="badge">LIVE</span>
      <span class="eye" [title]="i.t('stream.watchers')">👁 {{ m().watchers ?? 0 }}</span>
    </div>
    @if (m().isMe) {
      <div class="own" (click)="$event.stopPropagation()">
        <div class="you">{{ i.t('stream.youAreLive') }}</div>
        @if (s.capture(); as c) {
          <video class="mini" [appSrcObject]="c" autoplay playsinline [muted]="true"></video>
        }
        @for (w of s.watcherInfo(); track w.name) {
          <div class="w">
            <span [title]="w.name">👁 {{ voice.nameOf(w.name) }}</span>
            <span class="st" [class.bad]="w.state === 'failed'">
              @if (s.outStats()[w.name]; as st) {
                {{ st.fps ?? '–' }} fps · {{ st.bitrateKbps != null ? (st.bitrateKbps / 1000).toFixed(1) : '–' }} Mbps@if (st.limitation !== 'none' && st.limitation !== '?') { · {{ st.limitation }} }
              } @else {
                {{ i.t('voice.peer.' + w.state) }}
              }
            </span>
          </div>
        } @empty {
          <div class="muted small">{{ i.t('stream.noWatchers') }}</div>
        }
        <div class="btns">
          @if (s.hasAudio()) {
            <button type="button" class="alt" [class.off]="!s.sendAudio()" (click)="s.toggleAudio()">{{ s.sendAudio() ? i.t('audio.sending') : i.t('audio.off') }}</button>
          }
          <button type="button" class="alt" (click)="quality.set(!quality())">⚙ {{ i.t('share.quality') }}</button>
          <button type="button" class="stop" (click)="s.stop()">{{ i.t('stream.stop') }}</button>
        </div>
        @if (s.hasAudio() && s.sendAudio() && s.audioSource() === 'system') {
          <p class="warn small">{{ i.t('stream.echoShort') }}</p>
        }
        @if (quality()) {
          <app-quality-controls [live]="true" />
        }
      </div>
    } @else {
      <button type="button" class="watch" [disabled]="full()" (click)="$event.stopPropagation(); s.watch(m().username)">
        {{ full() ? i.t('stream.full') : i.t('stream.watch') }}
      </button>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; }
    .badges { display: flex; align-items: center; gap: 8px; }
    .badge { background: #ed4245; color: #fff; font-size: 11px; font-weight: 800; letter-spacing: 0.5px; padding: 2px 6px; border-radius: 4px; }
    .eye { font-size: 13px; color: #b5bac1; }
    .watch { background: #23a559; padding: 6px 14px; }
    .watch:disabled { background: #404249; }
    .own { width: 100%; display: flex; flex-direction: column; gap: 6px; text-align: left; cursor: default; }
    .you { font-weight: 700; color: #f38688; text-align: center; }
    .mini { width: 100%; max-height: 130px; background: #000; border-radius: 6px; object-fit: contain; }
    .w { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
    .st { color: #949ba4; font-size: 12px; }
    .st.bad { color: #ed4245; }
    .btns { display: flex; flex-wrap: wrap; gap: 6px; }
    .alt { background: #404249; padding: 4px 8px; font-size: 12px; }
    .alt.off { background: #ed4245; }
    .stop { background: #ed4245; padding: 4px 10px; font-size: 12px; }
    .warn { color: #e3b341; margin: 0; }
  `,
})
export class StreamTile {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly voice = inject(VoiceService);
  readonly m = input.required<RosterEntry>();
  protected readonly quality = signal(false);

  protected full(): boolean {
    return this.s.isFull(this.m().username, this.m().watchers);
  }
}
