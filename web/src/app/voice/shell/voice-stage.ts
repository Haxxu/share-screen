import { Component, inject, output, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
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
  imports: [Avatar, StreamTile, StreamView, MemberMenu],
  template: `
    <header>
      <!-- Chỉ hiện trên điện thoại: về danh sách kênh mà KHÔNG rời cuộc gọi -->
      <button type="button" class="back" (click)="back.emit()" [attr.aria-label]="i.t('voice.back')" [title]="i.t('voice.back')">←</button>
      @if (voice.currentChannel(); as c) {
        <span class="ico">🔊</span> {{ c.name }}
      }
    </header>
    @if (voice.notice(); as n) {
      <div class="notice" [class.error]="n.kind === 'error'">
        <span>{{ n.text }}</span>
        <button (click)="voice.dismissNotice()" [attr.aria-label]="i.t('settings.close')">✕</button>
      </div>
    }
    <div class="body" (click)="menu.set(null)">
      @if (voice.phase() === 'replaced') {
        <div class="center">
          <p>{{ i.t('voice.replaced') }}</p>
          <button class="pri" (click)="reload()">{{ i.t('voice.useHere') }}</button>
        </div>
      } @else if (voice.phase() === 'idle') {
        <div class="center">
          @if (voice.rejoinChannel()) {
            <button class="pri" (click)="voice.rejoin()">{{ i.t('voice.rejoin', { name: voice.rejoinName() }) }}</button>
          } @else {
            <p class="muted">{{ i.t('voice.stage.pick') }}</p>
          }
        </div>
      } @else if (streams.watching()) {
        <div class="watchbox">
          <app-stream-view />
          <div class="strip">
            @for (m of voice.roster(); track m.username) {
              <div class="chip" [class.dim]="dim(m)">
                <app-avatar [username]="m.username" [size]="36" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
                <span [title]="m.username">{{ voice.nameOf(m.username) }}</span>
                @if (isLive(m)) {
                  <span class="mini-live">LIVE</span>
                  @if (!m.isMe && m.username !== streams.watching()) {
                    <button type="button" class="mini-watch" (click)="streams.watch(m.username)" [disabled]="streams.isFull(m.username, m.watchers)">{{ i.t('stream.watch') }}</button>
                  }
                }
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="grid">
          @for (m of voice.roster(); track m.username) {
            <div class="tile" [class.dim]="dim(m)" [class.me]="m.isMe" [class.wide]="isLive(m)" (click)="open($event, m)" (contextmenu)="open($event, m)">
              <app-avatar [username]="m.username" [size]="96" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
              <div class="name" [title]="m.username">{{ voice.nameOf(m.username) }}@if (!m.isMe && badge(m.username); as b) { <span class="vol" [title]="i.t('voice.mutedForMe')">{{ b }}</span> }</div>
              @if (!m.isMe && m.status !== 'connected') {
                <div class="st" [class.bad]="m.status === 'failed'">{{ i.t('voice.peer.' + m.status) }}</div>
              } @else if (!m.connected) {
                <div class="st">{{ i.t('voice.peer.reconnecting') }}</div>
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
  styles: `
    :host { display: flex; flex-direction: column; background: #313338; min-width: 0; min-height: 0; }
    header { display: flex; align-items: center; gap: 6px; padding: 14px 16px; font-weight: 700; border-bottom: 1px solid #1e1f22; min-height: 49px; }
    .back { display: none; background: transparent; color: #dbdee1; font-size: 22px; line-height: 1; padding: 0; min-width: 44px; min-height: 44px; margin: -8px 0 -8px -10px; }
    .notice { display: flex; align-items: center; gap: 8px; justify-content: space-between; background: #5c4410; color: #f0b232; padding: 8px 16px; font-size: 13px; }
    .notice.error { background: #4a1d1f; color: #f38688; }
    .notice button { background: transparent; color: inherit; padding: 2px 8px; }
    .body { flex: 1; display: flex; align-items: center; justify-content: center; padding: 16px; text-align: center; overflow-y: auto; }
    .center { display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .pri { background: #5865f2; }
    .grid { display: flex; flex-wrap: wrap; gap: 32px; justify-content: center; align-items: flex-start; }
    .tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 16px 20px; border-radius: 8px; cursor: pointer; min-width: 140px; }
    .tile:not(.me):hover { background: #2b2d31; }
    .tile.dim app-avatar { opacity: 0.45; }
    .tile.wide { min-width: 300px; max-width: 360px; background: #2b2d31; border: 1px solid #ed4245; }
    .watchbox { width: 100%; align-self: flex-start; display: flex; flex-direction: column; gap: 12px; }
    .strip { display: flex; flex-wrap: wrap; gap: 12px; }
    .chip { display: flex; align-items: center; gap: 8px; background: #2b2d31; border-radius: 20px; padding: 4px 12px 4px 4px; font-size: 14px; }
    .chip.dim { opacity: 0.5; }
    .mini-live { background: #ed4245; color: #fff; font-size: 10px; font-weight: 800; padding: 1px 5px; border-radius: 3px; }
    .mini-watch { background: #23a559; padding: 2px 8px; font-size: 12px; }
    .mini-watch:disabled { background: #404249; }
    .name { font-weight: 600; }
    .vol { font-size: 11px; font-weight: 700; color: #949ba4; margin-left: 6px; }
    .st { font-size: 12px; color: #f0b232; }
    .st.bad { color: #ed4245; }

    /* Điện thoại: lưới 2 cột (ô đang live chiếm cả hàng), nội dung bắt đầu từ trên thay vì căn giữa dọc. */
    @media (max-width: 700px) {
      .back { display: block; }
      .body { align-items: flex-start; padding: 12px; }
      .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; width: 100%; }
      .tile { min-width: 0; padding: 14px 8px; }
      .tile.wide { grid-column: 1 / -1; min-width: 0; max-width: none; }
      .chip { min-height: 44px; }
      .mini-watch { min-height: 36px; padding: 4px 12px; }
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

  /** Huy hiệu khi âm lượng khác 100 %: 🔇 nếu 0, còn lại "150%". */
  protected badge(user: string): string {
    const v = this.cfg.volumeOf(user);
    if (v === 1) return '';
    return v === 0 ? '🔇' : Math.round(v * 100) + '%';
  }

  protected reload(): void {
    location.reload();
  }
}
