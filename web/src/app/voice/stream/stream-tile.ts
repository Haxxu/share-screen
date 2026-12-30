import { Component, inject, input, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { SrcObjectDirective } from '../../webrtc/src-object.directive';
import { RosterEntry, VoiceService } from '../voice.service';
import { Icon } from '../icon/icon';
import { PhoneQualityControls } from './phone-quality';
import { QualityControls } from './quality-controls';
import { StreamService } from './stream.service';

/**
 * Phần "đang live" trong ô thành viên (ô rộng hơn): nhãn LIVE đỏ, 👁 số người xem, nút Xem stream.
 * Với CHÍNH MÌNH: "Bạn đang live", preview nhỏ, tên người xem + trạng thái, chỉnh chất lượng, Dừng phát.
 * Avatar/tên/chỉnh âm lượng giọng vẫn do ô cha (VoiceStage) vẽ; mọi cú bấm ở đây chặn nổi bọt để không bật popover âm lượng.
 */
@Component({
  selector: 'app-stream-tile',
  imports: [SrcObjectDirective, QualityControls, PhoneQualityControls, Icon],
  host: { class: 'flex w-full flex-col items-center gap-2' },
  template: `
    <div class="flex items-center gap-2" (click)="$event.stopPropagation()">
      <span class="badge-live text-[11px]">LIVE</span>
      <span class="inline-flex items-center gap-1 text-[13px] text-soft" [title]="i.t('stream.watchers')"><app-icon name="eye" [size]="15" /> {{ m().watchers ?? 0 }}</span>
    </div>
    @if (m().isMe) {
      <div class="flex w-full cursor-default flex-col gap-1.5 text-left" (click)="$event.stopPropagation()">
        <div class="text-center font-bold text-danger-fg">{{ i.t(s.nativeState() === 'live' ? 'stream.phone.sharing' : 'stream.youAreLive') }}</div>
        @if (s.nativeState() === 'live') {
          <!-- Không có preview khi phát từ điện thoại: tự xem màn hình mình sẽ ra hình lặp vô tận -->
          <div class="flex flex-col items-center gap-1 rounded-md bg-surface-950 px-3 py-3 text-center">
            <app-icon name="monitor" [size]="28" class="text-brand-light" />
            @if (s.nativeInfo(); as n) {
              <span class="font-mono text-[13px] text-strong">{{ n.width }}×{{ n.height }} · {{ n.fps }} fps</span>
            }
            <span class="text-xs text-muted">{{ i.t('stream.phone.noPreview') }}</span>
          </div>
        }
        @if (s.capture(); as c) {
          <video class="max-h-32 w-full rounded-md bg-black object-contain" [appSrcObject]="c" autoplay playsinline [muted]="true"></video>
        }
        @for (w of s.watcherInfo(); track w.name) {
          <div class="flex justify-between gap-2 text-[13px]">
            <span class="inline-flex min-w-0 items-center gap-1" [title]="w.name"><app-icon name="eye" [size]="14" /> <span class="truncate">{{ voice.nameOf(w.name) }}</span></span>
            <span class="text-xs" [class]="w.state === 'failed' ? 'text-live' : 'text-muted'">
              @if (s.pausedWatchers().has(w.name)) {
                {{ i.t('stream.paused') }}
              } @else if (s.outStats()[w.name]; as st) {
                {{ st.fps ?? '–' }} fps · {{ st.bitrateKbps != null ? (st.bitrateKbps / 1000).toFixed(1) : '–' }} Mbps@if (st.limitation !== 'none' && st.limitation !== '?') { · {{ st.limitation }} }
              } @else {
                {{ i.t('voice.peer.' + w.state) }}
              }
            </span>
          </div>
        } @empty {
          <div class="text-[13px] text-muted">{{ i.t('stream.noWatchers') }}</div>
        }
        <div class="flex flex-wrap gap-1.5">
          @if (s.hasAudio()) {
            <button type="button" class="btn btn-sm" [class]="s.sendAudio() ? 'btn-secondary' : 'btn-danger'" (click)="s.toggleAudio()">{{ s.sendAudio() ? i.t('audio.sending') : i.t('audio.off') }}</button>
          }
          <button type="button" class="btn btn-secondary btn-sm phone:min-h-11" (click)="quality.set(!quality())"><app-icon name="settings" [size]="14" /> {{ i.t('share.quality') }}</button>
          <button type="button" class="btn btn-danger btn-sm" (click)="s.stop()">{{ i.t('stream.stop') }}</button>
        </div>
        @if (s.hasAudio() && s.sendAudio() && s.audioSource() === 'system') {
          <p class="m-0 text-[13px] text-warn">{{ i.t('stream.echoShort') }}</p>
        }
        @if (quality()) {
          @if (s.nativeState() === 'live') {
            <app-phone-quality />
          } @else {
            <app-quality-controls [live]="true" />
          }
        }
      </div>
    } @else {
      <button type="button" class="btn btn-success px-3.5 py-1.5" [disabled]="full()" (click)="$event.stopPropagation(); s.watch(m().username)">
        {{ full() ? i.t('stream.full') : i.t('stream.watch') }}
      </button>
    }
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
