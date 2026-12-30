import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
import { VoiceService } from '../voice.service';
import { StreamService } from '../stream/stream.service';
import { PeerStatsPanel } from './peer-stats-panel';
import { AndroidAudio } from '../route/android-audio.service';
import { ROUTE_ICONS, RouteList } from '../route/route-list';

/** Chỉ hiện khi đang ở trong kênh: trạng thái nối, tên kênh, ping, Chia sẻ màn hình, Ngắt kết nối. */
@Component({
  selector: 'app-voice-connected-panel',
  imports: [PeerStatsPanel, Icon, RouteList],
  host: { class: 'relative flex items-center gap-1 border-b border-surface-950 bg-surface-900 p-2 [&[hidden]]:hidden', '[hidden]': '!voice.channelId()' },
  template: `
    @if (voice.channelId(); as _id) {
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 text-[13px] font-bold" [class]="voice.phase() === 'joined' ? 'text-success' : 'text-warn'">
          <span class="size-2 shrink-0 rounded-full bg-current" [class.animate-pulse]="voice.phase() !== 'joined'"></span>{{ i.t(voice.phase() === 'joined' ? 'voice.connected' : 'voice.connecting') }}
        </div>
        @if (voice.micPaused()) {
          <div class="inline-flex items-center gap-1 rounded-sm bg-warn-bg px-1.5 text-xs font-bold text-warn" role="status" [title]="i.t('voice.micPausedHint')"><app-icon name="mic-off" [size]="12" /> {{ i.t('voice.micPaused') }}</div>
        }
        <div class="truncate text-xs text-muted">{{ voice.channelName() }}@if (voice.pingMs() != null) { · <button type="button" class="focus-ring cursor-pointer rounded-sm bg-transparent p-0 text-xs font-normal text-inherit underline decoration-dotted hover:text-text phone:min-h-11 phone:px-1" (click)="statsOpen.set(!statsOpen())" [title]="i.t('pstats.open')">{{ voice.pingMs() }} ms</button> }</div>
      </div>
      @if (statsOpen()) {
        <!-- Nền tối chỉ hiện trên điện thoại (bottom sheet): bấm ra ngoài để đóng -->
        <div class="fixed inset-0 z-90 hidden animate-fade-in bg-black/60 phone:block" (click)="statsOpen.set(false)"></div>
        <!-- Desktop: mở LÊN trên (panel này nằm sát đáy màn hình). Điện thoại: bottom sheet cố định ở đáy viewport -->
        <app-peer-stats-panel class="absolute bottom-full left-2 z-30 mb-1 phone:fixed phone:right-0 phone:bottom-0 phone:left-0 phone:z-91 phone:mb-0" (closed)="statsOpen.set(false)" />
      }
      @if (app.state(); as route) {
        <button class="icon-btn phone:size-11" (click)="routesOpen.set(true)" [title]="i.t('route.title')" [attr.aria-label]="i.t('route.title') + ': ' + i.t('route.' + route.active)"><app-icon [name]="routeIcons[route.active]" [size]="18" /></button>
        @if (routesOpen()) {
          <div class="fixed inset-0 z-90 animate-fade-in bg-black/60" (click)="routesOpen.set(false)"></div>
          <div class="fixed right-0 bottom-0 left-0 z-91 mx-auto flex max-h-[85dvh] max-w-120 animate-sheet-up flex-col gap-2 overflow-y-auto rounded-t-sheet bg-surface-700 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-sheet" role="dialog" aria-modal="true" [attr.aria-label]="i.t('route.title')" (keydown.escape)="routesOpen.set(false)">
            <div class="flex items-center justify-between">
              <b class="text-strong">{{ i.t('route.title') }}</b>
              <button type="button" class="icon-btn size-11" (click)="routesOpen.set(false)" [attr.aria-label]="i.t('settings.close')"><app-icon name="x" [size]="18" /></button>
            </div>
            <app-route-list />
          </div>
        }
      }
      <!-- Go Live: máy tính (getDisplayMedia) hoặc app Android quay được màn hình. Không có cả hai thì ẩn nút. -->
      @if (canShare()) {
        <button class="icon-btn" [class]="streams.live() ? 'bg-live! text-white!' : ''" (click)="share()" [title]="i.t(streams.live() ? 'stream.stop' : 'voice.share')" [attr.aria-label]="i.t(streams.live() ? 'stream.stop' : 'voice.share')"><app-icon name="monitor" [size]="18" /></button>
      }
      <button class="icon-btn hover:bg-danger! hover:text-white!" (click)="voice.leave()" [title]="i.t('voice.disconnect')" [attr.aria-label]="i.t('voice.disconnect')"><app-icon name="phone-hangup" [size]="18" /></button>
    }
  `,
})
export class VoiceConnectedPanel {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  protected readonly streams = inject(StreamService);
  protected readonly statsOpen = signal(false);
  protected readonly app = inject(AndroidAudio);
  protected readonly routesOpen = signal(false);
  protected readonly routeIcons = ROUTE_ICONS;
  protected readonly canShare = computed(() => this.streams.nativeAvailable() || !!navigator.mediaDevices?.getDisplayMedia);

  constructor() {
    // Rời kênh thì đóng panel (vòng đo dừng theo vì component bị huỷ).
    effect(() => {
      if (!this.voice.channelId()) untracked(() => (this.statsOpen.set(false), this.routesOpen.set(false)));
    });
  }

  /** V4: đang live → dừng phát; chưa → mở hộp thoại Go Live (thay cho việc mở /share ở tab mới như V1b). */
  protected share(): void {
    if (this.streams.live()) this.streams.stop();
    else this.streams.openDialog();
  }
}
