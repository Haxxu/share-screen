import { Component, inject, input, output, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { AudioSettingsService } from '../audio-settings.service';
import { VoiceServerInfo } from '../voice-protocol';
import { VoiceService } from '../voice.service';
import { MemberMenu, MenuAnchor, anchorFrom } from './member-menu';

/** Cột giữa: tên server và nhóm kênh đàm thoại (kèm người trong kênh). Panel đáy nay do Shell đặt (dock) để dùng chung với mobile. */
@Component({
  selector: 'app-channel-sidebar',
  imports: [Avatar, MemberMenu, Icon],
  host: { class: 'flex min-h-0 flex-col bg-surface-800' },
  template: `
    <header class="truncate border-b border-surface-950 px-4 py-3.5 font-bold text-strong shadow-[0_1px_0_rgba(0,0,0,0.2)]">{{ server()?.name }}</header>
    <div class="flex-1 overflow-y-auto p-2">
      <div class="caps px-2 pt-3 pb-1">{{ i.t('voice.channels') }}</div>
      @for (c of server()?.channels ?? []; track c.id) {
        <button class="focus-ring mt-0.5 flex w-full cursor-pointer items-center gap-2 rounded-md bg-transparent px-2 py-1.5 text-left text-[15px] font-medium text-muted transition-colors duration-150 hover:bg-surface-600 hover:text-text phone:min-h-11" [class]="c.id === voice.channelId() ? 'bg-surface-500! text-strong!' : ''" [attr.aria-current]="c.id === voice.channelId() ? 'true' : null" (click)="pick(c.id)">
          <app-icon name="volume" [size]="18" />
          <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
          @if (c.members.length) {
            <span class="rounded-full bg-surface-950/60 px-1.5 text-xs font-bold text-muted" [title]="i.t('voice.memberCount')">{{ c.members.length }}</span>
          }
        </button>
        @for (m of c.members; track m.username) {
          <!-- Thành viên là <button> để bàn phím/đọc màn hình dùng được; chỉ "có thể bấm" khi là người khác trong kênh mình đang ở -->
          <button type="button" class="focus-ring flex w-full items-center gap-2 rounded-md bg-transparent py-1 pr-2 pl-8 text-left text-sm font-normal text-soft transition-colors duration-150 phone:min-h-11" [class]="(canAdjust(c.id, m.username) ? 'cursor-pointer hover:bg-surface-600 hover:text-strong' : 'cursor-default') + (m.connected ? '' : ' opacity-50')" [attr.title]="c.id !== voice.channelId() ? i.t('voice.joinToAdjust') : null" (click)="openMenu($event, c.id, m.username)" (contextmenu)="openMenu($event, c.id, m.username)">
            <app-avatar [username]="m.username" [size]="24" [muted]="m.muted" [deafened]="m.deafened" [speaking]="c.id === voice.channelId() && voice.speaking().has(m.username)" />
            <span class="min-w-0 truncate" [title]="m.username">{{ voice.nameOf(m.username) }}</span>
            @if (c.id === voice.channelId() && badge(m.username); as b) {
              <span class="inline-flex items-center gap-0.5 text-[11px] text-muted" [title]="i.t('voice.volume')">
                @if (silent(m.username)) {
                  <app-icon name="volume-x" [size]="14" />
                } @else {
                  {{ b }}
                }
              </span>
            }
            @if (m.live) {
              <span class="badge-live ml-auto">LIVE</span>
            }
          </button>
        }
      }
    </div>
    @if (menu(); as mn) {
      <app-member-menu [username]="mn.user" [anchor]="mn.anchor" (closed)="menu.set(null)" />
    }
  `,
})
export class ChannelSidebar {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  private readonly auth = inject(AuthService);
  private readonly cfg = inject(AudioSettingsService);
  readonly server = input<VoiceServerInfo>();
  readonly select = output<string>();
  /** Menu thành viên đang mở (người + vị trí neo). */
  protected readonly menu = signal<{ user: string; anchor: MenuAnchor } | null>(null);

  protected pick(id: string): void {
    if (id !== this.voice.channelId()) this.select.emit(id); // bấm lại kênh đang ở: không làm gì
  }

  /** Chỉ chỉnh được âm lượng người KHÁC trong kênh MÌNH đang ở (kênh khác chưa có luồng audio nào để chỉnh). */
  protected canAdjust(channelId: string, user: string): boolean {
    return channelId === this.voice.channelId() && user !== this.auth.user();
  }

  /** Huy hiệu khi âm lượng khác 100 %: '150%' (khi bằng 0 thì template vẽ icon loa gạch chéo, xem silent()). */
  protected badge(user: string): string {
    const v = this.cfg.volumeOf(user);
    return v === 1 ? '' : Math.round(v * 100) + '%';
  }

  protected silent(user: string): boolean {
    return this.cfg.volumeOf(user) === 0;
  }

  protected openMenu(e: MouseEvent, channelId: string, user: string): void {
    if (!this.canAdjust(channelId, user)) return;
    if (e.type === 'contextmenu') e.preventDefault(); // thay menu chuột phải của trình duyệt (chỉ khi mình có menu để hiện)
    this.menu.set({ user, anchor: anchorFrom(e) });
  }
}
