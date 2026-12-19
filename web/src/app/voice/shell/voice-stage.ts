import { Component, HostListener, inject, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { RosterEntry, VoiceService } from '../voice.service';
import { AudioSettingsService } from '../audio-settings.service';

/** Vùng chính: avatar lớn của mọi người trong kênh mình đang ở, kèm trạng thái kết nối và chỉnh âm lượng từng người. */
@Component({
  selector: 'app-voice-stage',
  imports: [Avatar],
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
      } @else {
        <div class="grid">
          @for (m of voice.roster(); track m.username) {
            <div class="tile" [class.dim]="dim(m)" [class.me]="m.isMe" (click)="open($event, m)">
              <app-avatar [username]="m.username" [size]="96" [speaking]="m.speaking" [muted]="m.muted" [deafened]="m.deafened" />
              <div class="name">{{ m.username }}</div>
              @if (!m.isMe && m.status !== 'connected') {
                <div class="st" [class.bad]="m.status === 'failed'">{{ i.t('voice.peer.' + m.status) }}</div>
              } @else if (!m.connected) {
                <div class="st">{{ i.t('voice.peer.reconnecting') }}</div>
              }
              @if (selected() === m.username) {
                <div class="pop" (click)="$event.stopPropagation()">
                  <div class="lbl">{{ i.t('voice.volume') }}: {{ pct(m.username) }}%</div>
                  <input type="range" min="0" max="400" step="5" [value]="pct(m.username)" (input)="setVol(m.username, $any($event.target).value)" [attr.aria-label]="i.t('voice.volume')" />
                  <button class="reset" (click)="voice.setUserVolume(m.username, 1)">{{ i.t('voice.volumeReset') }}</button>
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
    .name { font-weight: 600; }
    .st { font-size: 12px; color: #f0b232; }
    .st.bad { color: #ed4245; }
    .pop { position: absolute; top: 100%; z-index: 20; margin-top: 4px; width: 220px; background: #111214; border-radius: 6px; padding: 12px; display: flex; flex-direction: column; gap: 8px; text-align: left; box-shadow: 0 8px 16px rgba(0, 0, 0, 0.4); cursor: default; }
    .lbl { font-size: 12px; font-weight: 700; color: #b5bac1; text-transform: uppercase; }
    .reset { background: #404249; padding: 4px 8px; font-size: 12px; align-self: flex-start; }
  `,
})
export class VoiceStage {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly selected = signal<string | null>(null);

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
