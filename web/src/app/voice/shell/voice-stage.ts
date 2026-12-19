import { Component, HostListener, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { RosterEntry, VoiceService } from '../voice.service';
import { AudioSettingsService } from '../audio-settings.service';
import { StreamService } from '../stream/stream.service';
import { StreamTile } from '../stream/stream-tile';
import { StreamView } from '../stream/stream-view';

/** Vùng chính: avatar lớn của mọi người trong kênh mình đang ở, kèm trạng thái kết nối và chỉnh âm lượng từng người. */
@Component({
  selector: 'app-voice-stage',
  imports: [Avatar, StreamTile, StreamView],
  template: `
    <header>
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
    <div class="body" (click)="selected.set(null)">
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
            <div class="tile" [class.dim]="dim(m)" [class.me]="m.isMe" [class.wide]="isLive(m)" (click)="open($event, m)">
              <app-avatar [username]="m.username" [size]="96" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
              <div class="name" [title]="m.username">{{ voice.nameOf(m.username) }}</div>
              @if (!m.isMe && m.status !== 'connected') {
                <div class="st" [class.bad]="m.status === 'failed'">{{ i.t('voice.peer.' + m.status) }}</div>
              } @else if (!m.connected) {
                <div class="st">{{ i.t('voice.peer.reconnecting') }}</div>
              }
              @if (isLive(m)) {
                <app-stream-tile [m]="m" />
              }
              @if (selected() === m.username) {
                <div class="pop" (click)="$event.stopPropagation()">
                  <div class="lbl">{{ i.t('voice.volume') }}: {{ pct(m.username) }}%</div>
                  <input type="range" min="0" max="400" step="5" [value]="pct(m.username)" (input)="setVol(m.username, $any($event.target).value)" [attr.aria-label]="i.t('voice.volume')" />
                  <button class="reset" (click)="voice.setUserVolume(m.username, 1)">{{ i.t('voice.volumeReset') }}</button>
                  @if (auth.admin() && !m.isMe) {
                    @if (confirmKick() === m.username) {
                      <div class="lbl">{{ i.t('voice.kick.confirm', { name: voice.nameOf(m.username) }) }}</div>
                      <div class="krow">
                        <button class="kick" (click)="kick(m.username)">{{ i.t('voice.kick.yes') }}</button>
                        <button class="reset" (click)="confirmKick.set(null)">{{ i.t('stream.cancel') }}</button>
                      </div>
                    } @else {
                      <button class="kick" (click)="confirmKick.set(m.username)">{{ i.t('voice.kick') }}</button>
                    }
                  }
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: #313338; min-width: 0; min-height: 0; }
    header { padding: 14px 16px; font-weight: 700; border-bottom: 1px solid #1e1f22; min-height: 49px; }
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
    .st { font-size: 12px; color: #f0b232; }
    .st.bad { color: #ed4245; }
    .pop { position: absolute; top: 100%; z-index: 20; margin-top: 4px; width: 220px; background: #111214; border-radius: 6px; padding: 12px; display: flex; flex-direction: column; gap: 8px; text-align: left; box-shadow: 0 8px 16px rgba(0, 0, 0, 0.4); cursor: default; }
    .lbl { font-size: 12px; font-weight: 700; color: #b5bac1; text-transform: uppercase; }
    .reset { background: #404249; padding: 4px 8px; font-size: 12px; align-self: flex-start; }
    .kick { background: #ed4245; padding: 4px 8px; font-size: 12px; align-self: flex-start; }
    .krow { display: flex; gap: 6px; }
  `,
})
export class VoiceStage {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly streams = inject(StreamService);
  protected readonly auth = inject(AuthService);
  protected readonly selected = signal<string | null>(null);
  /** Người đang chờ xác nhận kick (bước confirm tránh bấm nhầm). */
  protected readonly confirmKick = signal<string | null>(null);

  constructor() {
    // Đóng/đổi popover thì bỏ bước xác nhận dang dở.
    effect(() => {
      this.selected();
      untracked(() => this.confirmKick.set(null));
    });
  }

  protected kick(user: string): void {
    this.voice.kick(user);
    this.confirmKick.set(null);
    this.selected.set(null);
  }

  /** Của mình: lấy từ trạng thái cục bộ cho tức thì; của người khác: từ danh sách server. */
  protected isLive(m: RosterEntry): boolean {
    return m.isMe ? this.streams.live() : !!m.live;
  }

  protected dim(m: RosterEntry): boolean {
    return !m.connected || (!m.isMe && m.status !== 'connected');
  }

  protected open(e: Event, m: RosterEntry): void {
    e.stopPropagation();
    if (m.isMe) return; // âm lượng của chính mình không có nghĩa
    this.selected.update((s) => (s === m.username ? null : m.username));
  }

  protected pct(user: string): number {
    return Math.round(this.cfg.volumeOf(user) * 100);
  }

  protected setVol(user: string, percent: string): void {
    this.voice.setUserVolume(user, Number(percent) / 100);
  }

  protected reload(): void {
    location.reload();
  }

  @HostListener('document:keydown.escape')
  protected closePopover(): void {
    this.selected.set(null);
  }
}
