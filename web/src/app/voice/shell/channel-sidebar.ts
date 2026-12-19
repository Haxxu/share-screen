import { Component, inject, input, output } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Avatar } from '../avatar/avatar';
import { VoiceServerInfo } from '../voice-protocol';
import { VoiceService } from '../voice.service';

/** Cột giữa: tên server, nhóm kênh đàm thoại (kèm người trong kênh), và panel ở đáy (ng-content). */
@Component({
  selector: 'app-channel-sidebar',
  imports: [Avatar],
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
          <div class="member" [class.dim]="!m.connected">
            <app-avatar [username]="m.username" [size]="24" [muted]="m.muted" [deafened]="m.deafened" [speaking]="c.id === voice.channelId() && voice.speaking().has(m.username)" />
            <span class="mname" [title]="m.username">{{ voice.nameOf(m.username) }}</span>
            @if (m.live) {
              <span class="live">LIVE</span>
            }
          </div>
        }
      }
    </div>
    <ng-content />
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: #2b2d31; min-height: 0; }
    header { padding: 14px 16px; font-weight: 700; border-bottom: 1px solid #1e1f22; box-shadow: 0 1px 0 rgba(0, 0, 0, 0.2); }
    .list { flex: 1; overflow-y: auto; padding: 8px; }
    .group { font-size: 12px; font-weight: 700; color: #949ba4; padding: 12px 8px 4px; }
    .chan { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: transparent; color: #949ba4; padding: 6px 8px; font-size: 15px; }
    .chan:hover { background: #35373c; color: #dbdee1; }
    .chan.on { background: #404249; color: #fff; }
    .member { display: flex; align-items: center; gap: 8px; padding: 3px 8px 3px 32px; color: #b5bac1; font-size: 14px; }
    .member.dim { opacity: 0.5; }
    .cname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { font-size: 12px; font-weight: 700; color: #949ba4; }
    .mname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .live { margin-left: auto; background: #ed4245; color: #fff; font-size: 10px; font-weight: 800; padding: 1px 5px; border-radius: 3px; }
  `,
})
export class ChannelSidebar {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  readonly server = input<VoiceServerInfo>();
  readonly select = output<string>();

  protected pick(id: string): void {
    if (id !== this.voice.channelId()) this.select.emit(id); // bấm lại kênh đang ở: không làm gì
  }
}
