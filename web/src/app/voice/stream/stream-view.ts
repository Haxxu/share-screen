import { Component, inject, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { LivePlayer } from '../../view/live-player/live-player';
import { VoiceControlsService } from '../voice-controls.service';
import { VoiceService } from '../voice.service';
import { StreamService } from './stream.service';

/**
 * Stream đang xem, hiện LỚN ngay trong trang voice (VOICE.md §6). Dùng lại LivePlayer của /view:
 * toàn màn hình, 0–400 % âm lượng (đây là âm lượng STREAM, tách khỏi âm lượng giọng từng người), PiP, giữ màn hình sáng.
 * Cuộc gọi voice vẫn chạy bình thường bên dưới (peer riêng, VD6). Đang deafen thì tiếng stream cũng tắt (như Discord).
 */
@Component({
  selector: 'app-stream-view',
  imports: [LivePlayer],
  template: `
    <div class="head">
      <span class="badge">LIVE</span>
      <b [title]="s.watching() ?? ''">{{ i.t('stream.watching', { name: voice.nameOf(s.watching() ?? '') }) }}</b>
      <span class="spacer"></span>
      <button type="button" class="alt" (click)="showStats.set(!showStats())">📊 {{ i.t('stream.stats') }}</button>
      <button type="button" class="stop" (click)="s.unwatch()">{{ i.t('stream.stopWatching') }}</button>
    </div>
    <app-live-player [stream]="s.remote()" [forceMute]="controls.deafened()">
      <!-- Chèn đè lên video, kể cả khi toàn màn hình -->
      @if (s.watchState() !== 'connected') {
        <div class="player-overlay">⏳ {{ i.t(s.watchState() === 'reconnecting' ? 'view.recoverLost' : 'view.connecting') }}</div>
      }
      @if (showStats() && s.inStats(); as st) {
        <div class="stats-ov">
          {{ st.width ?? '–' }}×{{ st.height ?? '–' }} · {{ st.fps ?? '–' }} fps · {{ st.bitrateKbps != null ? (st.bitrateKbps / 1000).toFixed(1) : '–' }} Mbps<br />
          {{ st.codec }} · {{ i.t('stats.loss') }} {{ st.lossPct ?? '–' }}% · {{ i.t('stats.jitter') }} {{ st.jitterMs ?? '–' }} ms · RTT {{ st.rttMs ?? '–' }} ms
        </div>
      }
    </app-live-player>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; width: 100%; min-width: 0; text-align: left; }
    .head { display: flex; align-items: center; gap: 8px; }
    .spacer { flex: 1; }
    .badge { background: #ed4245; color: #fff; font-size: 11px; font-weight: 800; padding: 2px 6px; border-radius: 4px; }
    .alt { background: #404249; padding: 4px 10px; font-size: 13px; }
    .stop { background: #ed4245; padding: 4px 12px; font-size: 13px; }
    .stats-ov { position: absolute; top: 44px; left: 10px; background: rgba(0, 0, 0, 0.7); color: #dbdee1; font: 12px/1.5 ui-monospace, Consolas, monospace; padding: 6px 10px; border-radius: 6px; pointer-events: none; }
    /* Điện thoại: tiêu đề xuống dòng được, nút Ngừng xem to và rõ; player tự chiếm full rộng 16:9 */
    @media (max-width: 700px) { .head { flex-wrap: wrap; } .stop, .alt { min-height: 44px; padding: 6px 14px; font-size: 14px; } .stop { order: 5; } }
  `,
})
export class StreamView {
  protected readonly i = inject(I18n);
  protected readonly s = inject(StreamService);
  protected readonly voice = inject(VoiceService);
  protected readonly controls = inject(VoiceControlsService);
  protected readonly showStats = signal(false);
}
