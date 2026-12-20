import { Component, inject, input, output, signal } from '@angular/core';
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
  imports: [Avatar, MemberMenu],
  template: `
    <header>{{ server()?.name }}</header>
    <div class="list">
      <div class="group">{{ i.t('voice.channels') }}</div>
      @for (c of server()?.channels ?? []; track c.id) {
        <button class="chan" [class.on]="c.id === voice.channelId()" (click)="pick(c.id)">
          <span class="ico">🔊</span> <span class="cname">{{ c.name }}</span>
          @if (c.members.length) {
            <span class="count" [title]="i.t('voice.memberCount')">{{ c.members.length }}</span>
          }
        </button>
        @for (m of c.members; track m.username) {
          <button type="button" class="member" [class.dim]="!m.connected" [class.can]="canAdjust(c.id, m.username)" [attr.title]="c.id !== voice.channelId() ? i.t('voice.joinToAdjust') : null" (click)="openMenu($event, c.id, m.username)" (contextmenu)="openMenu($event, c.id, m.username)">
            <app-avatar [username]="m.username" [size]="24" [muted]="m.muted" [deafened]="m.deafened" [speaking]="c.id === voice.channelId() && voice.speaking().has(m.username)" />
            <span class="mname" [title]="m.username">{{ voice.nameOf(m.username) }}</span>
            @if (c.id === voice.channelId() && badge(m.username); as b) {
              <span class="vol" [title]="i.t('voice.volume')">{{ b }}</span>
            }
            @if (m.live) {
              <span class="live">LIVE</span>
            }
          </button>
        }
      }
    </div>
    @if (menu(); as mn) {
      <app-member-menu [username]="mn.user" [anchor]="mn.anchor" (closed)="menu.set(null)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: #2b2d31; min-height: 0; }
    header { padding: 14px 16px; font-weight: 700; border-bottom: 1px solid #1e1f22; box-shadow: 0 1px 0 rgba(0, 0, 0, 0.2); }
    .list { flex: 1; overflow-y: auto; padding: 8px; }
    .group { font-size: 12px; font-weight: 700; color: #949ba4; padding: 12px 8px 4px; }
    .chan { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: transparent; color: #949ba4; padding: 6px 8px; font-size: 15px; }
    .chan:hover { background: #35373c; color: #dbdee1; }
    .chan.on { background: #404249; color: #fff; }
    /* Thành viên là <button> để bàn phím/đọc màn hình dùng được; chỉ "có thể bấm" khi là người khác trong kênh mình đang ở */
    .member { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: transparent; border-radius: 4px; padding: 3px 8px 3px 32px; color: #b5bac1; font-size: 14px; font-weight: 400; cursor: default; }
    .member.can { cursor: pointer; }
    .member.can:hover { background: #35373c; }
    .member.dim { opacity: 0.5; }
    .cname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { font-size: 12px; font-weight: 700; color: #949ba4; }
    .mname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vol { font-size: 11px; color: #949ba4; }
    .live { margin-left: auto; background: #ed4245; color: #fff; font-size: 10px; font-weight: 800; padding: 1px 5px; border-radius: 3px; }
    /* Điện thoại: dòng kênh/thành viên cao >= 44 px cho ngón tay */
    @media (max-width: 700px) { .chan, .member { min-height: 44px; } }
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

  /** Huy hiệu khi âm lượng khác 100 %: 🔇 nếu 0, còn lại "150%". */
  protected badge(user: string): string {
    const v = this.cfg.volumeOf(user);
    if (v === 1) return '';
    return v === 0 ? '🔇' : Math.round(v * 100) + '%';
  }

  protected openMenu(e: MouseEvent, channelId: string, user: string): void {
    if (!this.canAdjust(channelId, user)) return;
    if (e.type === 'contextmenu') e.preventDefault(); // thay menu chuột phải của trình duyệt (chỉ khi mình có menu để hiện)
    this.menu.set({ user, anchor: anchorFrom(e) });
  }
}
