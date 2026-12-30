import { Component, inject, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { LivePlayer } from '../../view/live-player/live-player';
import { Icon } from '../icon/icon';
import { VoiceControlsService } from '../voice-controls.service';
import { VoiceService } from '../voice.service';
import { StreamService } from './stream.service';
import { WATCH_QUALITIES, WatchQuality } from './watch-quality';

/**
 * Stream đang xem, hiện LỚN ngay trong trang voice (VOICE.md §6). Dùng lại LivePlayer của /view:
 * toàn màn hình, 0–400 % âm lượng (đây là âm lượng STREAM, tách khỏi âm lượng giọng từng người), PiP, giữ màn hình sáng.
 * Cuộc gọi voice vẫn chạy bình thường bên dưới (peer riêng, VD6). Đang deafen thì tiếng stream cũng tắt (như Discord).
 */
@Component({
  selector: 'app-stream-view',
  imports: [LivePlayer, Icon],
  host: { class: 'flex w-full min-w-0 flex-col gap-2 text-left' },
  template: `
    <div class="flex flex-wrap items-center gap-2 [&>button]:whitespace-nowrap">
      <span class="badge-live text-[11px]">LIVE</span>
      <b class="min-w-0 truncate text-strong" [title]="s.watching() ?? ''">{{ i.t('stream.watching', { name: voice.nameOf(s.watching() ?? '') }) }}</b>
      <span class="flex-1"></span>
      <select class="field w-auto py-1 text-xs phone:order-3 phone:min-h-11 phone:flex-1 phone:text-sm" [attr.aria-label]="i.t('watch.quality')" [title]="i.t('watch.quality')" (change)="setQuality($any($event.target).value)">
        @for (q of qualities; track q) {
          <option [value]="q" [selected]="s.watchQuality() === q">{{ i.t('watch.' + q) }}</option>
        }
      </select>
      <button type="button" class="btn btn-secondary btn-sm phone:order-4" (click)="showStats.set(!showStats())"><app-icon name="chart" [size]="14" /> {{ i.t('stream.stats') }}</button>
      <button type="button" class="btn btn-danger btn-sm phone:order-5" (click)="s.unwatch()">{{ i.t('stream.stopWatching') }}</button>
    </div>
    <app-live-player [stream]="s.remote()" [forceMute]="controls.deafened()">
      <!-- Chèn đè lên video, kể cả khi toàn màn hình -->
      @if (s.watchState() !== 'connected') {
        <div class="player-overlay"><app-icon name="clock" [size]="16" class="mr-1" /> {{ i.t(s.watchState() === 'reconnecting' ? 'view.recoverLost' : 'view.connecting') }}</div>
      }
      @if (showStats() && s.inStats(); as st) {
        <div class="pointer-events-none absolute top-11 left-2.5 rounded-md bg-black/70 px-2.5 py-1.5 font-mono text-xs leading-normal text-text">
          {{ st.width ?? '–' }}×{{ st.height ?? '–' }} · {{ st.fps ?? '–' }} fps · {{ st.bitrateKbps != null ? (st.bitrateKbps / 1000).toFixed(1) : '–' }} Mbps<br />
          {{ st.codec }} · {{ i.t('stats.loss') }} {{ st.lossPct ?? '–' }}% · {{ i.t('stats.jitter') }} {{ st.jitterMs ?? '–' }} ms · RTT {{ st.rttMs ?? '–' }} ms
        </div>
      }
    </app-live-player>
  `,
})
export class StreamView {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly voice = inject(VoiceService);
  protected readonly controls = inject(VoiceControlsService);
  protected readonly showStats = signal(false);
  protected readonly qualities = WATCH_QUALITIES;

  protected setQuality(q: WatchQuality): void {
    this.s.setWatchQuality(q);
  }
}
