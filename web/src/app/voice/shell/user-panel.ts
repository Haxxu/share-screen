import { Component, HostListener, inject, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { AudioSettingsService } from '../audio-settings.service';
import { SettingsDialog } from '../settings/settings-dialog';
import { VoiceControlsService } from '../voice-controls.service';
import { VoiceService } from '../voice.service';

/** Đáy sidebar: avatar + tên, nút mic, tai nghe, cài đặt. Bấm mic/tai nghe ghi vào mic thật qua VoiceService. */
@Component({
  selector: 'app-user-panel',
  imports: [Avatar, SettingsDialog],
  template: `
    <app-avatar [username]="name()" [size]="32" [muted]="c.micMuted()" [deafened]="c.deafened()" [speaking]="voice.speaking().has(name())" />
    <span class="name" [title]="name()">{{ voice.nameOf(name()) }}</span>
    <button class="ib" [class.off]="c.micOff()" [class.tx]="voice.transmitting()" (click)="c.toggleMute()" [title]="i.t(c.micOff() ? 'panel.muteOff' : 'panel.muteOn') + ' (Ctrl+Shift+M)'" [attr.aria-label]="i.t(c.micOff() ? 'panel.muteOff' : 'panel.muteOn')" [attr.aria-keyshortcuts]="'Control+Shift+M'" [attr.aria-pressed]="c.micOff()">🎙</button>
    <button class="ib" [class.off]="c.deafened()" (click)="c.toggleDeafen()" [title]="i.t(c.deafened() ? 'panel.deafenOff' : 'panel.deafenOn') + ' (Ctrl+Shift+D)'" [attr.aria-label]="i.t(c.deafened() ? 'panel.deafenOff' : 'panel.deafenOn')" [attr.aria-keyshortcuts]="'Control+Shift+D'" [attr.aria-pressed]="c.deafened()">🎧</button>
    <button class="ib" (click)="settingsOpen.set(true)" [title]="i.t('panel.settings')" [attr.aria-label]="i.t('panel.settings')">⚙</button>
    @if (settingsOpen()) {
      <app-settings-dialog (closed)="settingsOpen.set(false)" />
    }
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 4px; padding: 8px; background: #232428; }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14px; margin-left: 4px; }
    .ib { position: relative; width: 32px; height: 32px; padding: 0; background: transparent; font-size: 17px; color: #b5bac1; }
    .ib:hover { background: #35373c; }
    /* Đang phát tiếng thật (Voice Activity vượt ngưỡng / giữ phím PTT): nút mic sáng xanh */
    .ib.tx { color: #23a559; }
    /* Gạch chéo đỏ khi tắt */
    .ib.off { color: #ed4245; }
    .ib.off::after { content: ''; position: absolute; left: 6px; right: 6px; top: 50%; height: 2px; background: #ed4245; transform: rotate(-45deg); }
    /* Điện thoại: nút >= 44 px (gạch chéo canh lại theo kích thước mới) */
    @media (max-width: 700px) { .ib { width: 44px; height: 44px; } .ib.off::after { left: 10px; right: 10px; } }
  `,
})
export class UserPanel {
  protected readonly i = inject(I18n);
  protected readonly c = inject(VoiceControlsService);
  protected readonly voice = inject(VoiceService);
  private readonly auth = inject(AuthService);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly settingsOpen = signal(false);
  protected name(): string {
    return this.auth.user() ?? '?';
  }

  /**
   * Phím tắt (chỉ khi tab đang focus: trình duyệt không cho trang đọc phím toàn hệ thống). Dùng e.code (KeyM/KeyD) để
   * không phụ thuộc bố cục bàn phím. PTT chỉ phản ứng với đúng phím PTT đã gán, nên hai bên không đạp lên nhau;
   * ở đây còn bỏ qua khi đang gán phím PTT và khi đang gõ chữ.
   */
  @HostListener('document:keydown', ['$event'])
  protected onShortcut(e: KeyboardEvent): void {
    if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || e.repeat) return;
    if (e.code !== 'KeyM' && e.code !== 'KeyD') return;
    if (this.cfg.recordingKey()) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    e.preventDefault();
    if (e.code === 'KeyM') this.c.toggleMute();
    else this.c.toggleDeafen();
  }
}
