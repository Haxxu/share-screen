import { Component, inject, output, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
import { Avatar } from '../avatar/avatar';
import { RosterEntry, VoiceService } from '../voice.service';
import { AudioSettingsService } from '../audio-settings.service';
import { StreamService } from '../stream/stream.service';
import { StreamTile } from '../stream/stream-tile';
import { StreamView } from '../stream/stream-view';
import { MemberMenu, MenuAnchor, anchorFrom } from './member-menu';

/** Vùng chính: avatar lớn của mọi người trong kênh mình đang ở, kèm trạng thái kết nối và chỉnh âm lượng từng người. */
@Component({
  selector: 'app-voice-stage',
  imports: [Avatar, StreamTile, StreamView, MemberMenu, Icon],
  host: { class: 'flex min-h-0 min-w-0 flex-col bg-surface-700' },
  template: `
    <header class="flex min-h-12.25 items-center gap-2 border-b border-surface-950 px-4 py-2 font-bold text-strong shadow-[0_1px_0_rgba(0,0,0,0.2)]">
      <!-- Chỉ hiện trên điện thoại: về danh sách kênh mà KHÔNG rời cuộc gọi -->
      <button type="button" class="icon-btn -ml-2 hidden phone:inline-grid" (click)="back.emit()" [attr.aria-label]="i.t('voice.back')" [title]="i.t('voice.back')"><app-icon name="arrow-left" [size]="22" /></button>
      @if (voice.currentChannel(); as c) {
        <app-icon name="volume" [size]="20" class="text-muted" /> <span class="truncate">{{ c.name }}</span>
      }
    </header>
    @if (voice.notice(); as n) {
      <div class="flex items-center justify-between gap-2 px-4 py-2 text-[13px]" [class]="n.kind === 'error' ? 'bg-danger-bg text-danger-fg' : 'bg-warn-bg text-warn'" role="status">
        <span>{{ n.text }}</span>
        <button class="icon-btn size-7 text-inherit phone:size-11" (click)="voice.dismissNotice()" [attr.aria-label]="i.t('settings.close')"><app-icon name="x" [size]="16" /></button>
      </div>
    }
    <div class="flex flex-1 items-center justify-center overflow-y-auto p-4 text-center phone:items-start phone:p-3" (click)="menu.set(null)">
      @if (voice.phase() === 'replaced') {
        <div class="flex flex-col items-center gap-3">
          <p>{{ i.t('voice.replaced') }}</p>
          <button class="btn" (click)="reload()">{{ i.t('voice.useHere') }}</button>
        </div>
      } @else if (voice.phase() === 'idle') {
        <div class="flex flex-col items-center gap-3">
          @if (voice.rejoinChannel()) {
            <button class="btn" (click)="voice.rejoin()">{{ i.t('voice.rejoin', { name: voice.rejoinName() }) }}</button>
          } @else {
            <p class="text-muted">{{ i.t('voice.stage.pick') }}</p>
          }
        </div>
      } @else if (streams.watching()) {
        <div class="flex w-full flex-col gap-3 self-start">
          <app-stream-view />
          <div class="flex flex-wrap gap-2.5">
            @for (m of voice.roster(); track m.username) {
              <div class="flex items-center gap-2 rounded-full bg-surface-800 py-1 pr-3 pl-1 text-sm phone:min-h-11" [class.opacity-50]="dim(m)">
                <app-avatar [username]="m.username" [size]="36" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
                <span [title]="m.username">{{ voice.nameOf(m.username) }}</span>
                @if (isLive(m)) {
                  <span class="badge-live">LIVE</span>
                  @if (!m.isMe && m.username !== streams.watching()) {
                    <button type="button" class="btn btn-success btn-sm phone:min-h-9" (click)="streams.watch(m.username)" [disabled]="streams.isFull(m.username, m.watchers)">{{ i.t('stream.watch') }}</button>
                  }
                }
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="flex flex-wrap items-start justify-center gap-4 phone:grid phone:w-full phone:grid-cols-2 phone:gap-2">
          @for (m of voice.roster(); track m.username) {
            <div class="relative flex min-w-36 flex-col items-center gap-2.5 rounded-xl bg-surface-800/60 px-5 py-4 transition-colors duration-150 phone:min-w-0 phone:px-2 phone:py-3.5" [class]="tileClass(m)" (click)="open($event, m)" (contextmenu)="open($event, m)">
              <app-avatar [class]="dim(m) ? 'opacity-45' : ''" [username]="m.username" [size]="96" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
              <div class="inline-flex max-w-full items-center font-semibold text-strong" [title]="m.username"><span class="truncate">{{ voice.nameOf(m.username) }}</span>@if (!m.isMe && badge(m.username); as b) { <span class="ml-1.5 inline-flex items-center text-[11px] font-bold text-muted" [title]="i.t('voice.mutedForMe')">@if (silent(m.username)) { <app-icon name="volume-x" [size]="14" /> } @else { {{ b }} }</span> }</div>
              @if (m.isMe && voice.micPaused()) {
                <div class="rounded-sm bg-warn-bg px-1.5 text-xs font-bold text-warn" role="status" [title]="i.t('voice.micPausedHint')">{{ i.t('voice.micPaused') }}</div>
              }
              @if (!m.isMe && m.status !== 'connected') {
                <div class="text-xs" [class]="m.status === 'failed' ? 'text-live' : 'text-warn'">{{ i.t('voice.peer.' + m.status) }}</div>
              } @else if (!m.connected) {
                <div class="text-xs text-warn">{{ i.t('voice.peer.reconnecting') }}</div>
              }
              @if (isLive(m)) {
                <app-stream-tile [m]="m" />
              }
            </div>
          }
        </div>
      }
    </div>
    @if (menu(); as mn) {
      <app-member-menu [username]="mn.user" [anchor]="mn.anchor" (closed)="menu.set(null)" />
    }
  `,
})
export class VoiceStage {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly streams = inject(StreamService);
  /** Shell dùng cho nút ← (điện thoại). */
  readonly back = output<void>();
  /** Menu thành viên đang mở (người + vị trí neo). */
  protected readonly menu = signal<{ user: string; anchor: MenuAnchor } | null>(null);

  /** Của mình: lấy từ trạng thái cục bộ cho tức thì; của người khác: từ danh sách server. */
  protected isLive(m: RosterEntry): boolean {
    return m.isMe ? this.streams.live() : !!m.live;
  }

  protected dim(m: RosterEntry): boolean {
    return !m.connected || (!m.isMe && m.status !== 'connected');
  }

  /** Bấm hoặc chuột phải vào ô người khác để chỉnh âm lượng; ô của chính mình không có nghĩa. */
  protected open(e: MouseEvent, m: RosterEntry): void {
    e.stopPropagation();
    if (m.isMe) return;
    if (e.type === 'contextmenu') e.preventDefault();
    this.menu.set({ user: m.username, anchor: anchorFrom(e) });
  }

  /** Huy hiệu khi âm lượng khác 100 %: '150%' (bằng 0 thì template vẽ icon loa gạch chéo, xem silent()). */
  protected badge(user: string): string {
    const v = this.cfg.volumeOf(user);
    return v === 1 ? '' : Math.round(v * 100) + '%';
  }

  protected silent(user: string): boolean {
    return this.cfg.volumeOf(user) === 0;
  }

  /** Class của ô thành viên (chuỗi đầy đủ để Tailwind quét được): ô đang live rộng hơn, viền đỏ; ô người khác có hover. */
  protected tileClass(m: RosterEntry): string {
    const hover = m.isMe ? 'cursor-pointer' : 'cursor-pointer hover:bg-surface-800';
    return this.isLive(m) ? hover + ' min-w-75 max-w-90 border border-live bg-surface-800! shadow-glow-live phone:col-span-full phone:max-w-none phone:min-w-0' : hover;
  }

  protected reload(): void {
    location.reload();
  }
}
