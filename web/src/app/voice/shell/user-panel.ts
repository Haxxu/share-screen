import { Component, HostListener, inject, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { AudioSettingsService } from '../audio-settings.service';
import { Icon } from '../icon/icon';
import { SettingsDialog } from '../settings/settings-dialog';
import { VoiceControlsService } from '../voice-controls.service';
import { VoiceService } from '../voice.service';
import { AccountMenu } from './account-menu';

/** Đáy sidebar: avatar + tên, nút mic, tai nghe, cài đặt. Bấm mic/tai nghe ghi vào mic thật qua VoiceService. */
@Component({
  selector: 'app-user-panel',
  imports: [Avatar, SettingsDialog, Icon, AccountMenu],
  host: { class: 'flex items-center gap-1 bg-surface-900 p-2' },
  template: `
    <!-- Vùng avatar + tên là một nút: bấm mở menu tài khoản (Edit profile / Log out) -->
    <button #trigger type="button" class="focus-ring -m-0.5 mr-auto flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent p-0.5 text-left hover:bg-surface-700 phone:min-h-11" aria-haspopup="menu" [attr.aria-expanded]="menuOpen()" [title]="i.t('account.menu')" [attr.aria-label]="i.t('account.menu') + ': ' + voice.nameOf(name())" (click)="toggleMenu(trigger)">
      <app-avatar [username]="name()" [size]="32" [muted]="c.micMuted()" [deafened]="c.deafened()" [speaking]="voice.speaking().has(name())" />
      <span class="ml-1 min-w-0 flex-1 truncate text-sm font-semibold text-strong">{{ voice.nameOf(name()) }}</span>
    </button>
    <!-- tx = đang phát tiếng thật (Voice Activity vượt ngưỡng / giữ phím PTT): mic sáng xanh; off = tắt: đỏ + icon gạch chéo -->
    <button class="icon-btn" [class]="c.micOff() ? 'text-live!' : voice.transmitting() ? 'text-success!' : ''" (click)="c.toggleMute()" [title]="i.t(c.micOff() ? 'panel.muteOff' : 'panel.muteOn') + ' (Ctrl+Shift+M)'" [attr.aria-label]="i.t(c.micOff() ? 'panel.muteOff' : 'panel.muteOn')" [attr.aria-keyshortcuts]="'Control+Shift+M'" [attr.aria-pressed]="c.micOff()"><app-icon [name]="c.micOff() ? 'mic-off' : 'mic'" [size]="20" /></button>
    <button class="icon-btn" [class]="c.deafened() ? 'text-live!' : ''" (click)="c.toggleDeafen()" [title]="i.t(c.deafened() ? 'panel.deafenOff' : 'panel.deafenOn') + ' (Ctrl+Shift+D)'" [attr.aria-label]="i.t(c.deafened() ? 'panel.deafenOff' : 'panel.deafenOn')" [attr.aria-keyshortcuts]="'Control+Shift+D'" [attr.aria-pressed]="c.deafened()"><app-icon [name]="c.deafened() ? 'headphones-off' : 'headphones'" [size]="20" /></button>
    <button class="icon-btn" (click)="settingsTab.set('voice'); settingsOpen.set(true)" [title]="i.t('panel.settings')" [attr.aria-label]="i.t('panel.settings')"><app-icon name="settings" [size]="20" /></button>
    @if (menuOpen()) {
      <app-account-menu [anchor]="anchor()" (closed)="closeMenu()" (edit)="editProfile()" />
    }
    @if (settingsOpen()) {
      <app-settings-dialog [initialTab]="settingsTab()" (closed)="settingsOpen.set(false)" />
    }
  `,
})
export class UserPanel {
  protected readonly i = inject(I18n);
  protected readonly c = inject(VoiceControlsService);
  protected readonly voice = inject(VoiceService);
  private readonly auth = inject(AuthService);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly settingsOpen = signal(false);
  protected readonly settingsTab = signal<'voice' | 'account'>('voice');
  protected readonly menuOpen = signal(false);
  protected readonly anchor = signal<{ x: number; bottom: number } | null>(null);
  private triggerEl: HTMLElement | null = null;

  protected toggleMenu(trigger: HTMLElement): void {
    if (this.menuOpen()) return this.closeMenu();
    const r = trigger.getBoundingClientRect();
    this.triggerEl = trigger;
    this.anchor.set({ x: r.left, bottom: window.innerHeight - r.top + 4 });
    this.menuOpen.set(true);
  }

  /** Đóng menu và trả focus về nút mở (a11y: bàn phím không bị rơi về đầu trang). */
  protected closeMenu(): void {
    this.menuOpen.set(false);
    this.triggerEl?.focus();
  }

  protected editProfile(): void {
    this.settingsTab.set('account');
    this.menuOpen.set(false);
    this.settingsOpen.set(true);
  }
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
