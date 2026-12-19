import { Component, inject, input, output } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { avatarColor } from '../avatar/avatar';
import { VoiceServerInfo } from '../voice-protocol';

/** Cột trái: mỗi server một icon tròn. Nút "＋" tắt cho tới khi có DB để tạo server (VOICE.md §6). */
@Component({
  selector: 'app-server-rail',
  template: `
    @for (s of servers(); track s.id) {
      <button class="srv" [class.on]="s.id === activeId()" [style.background]="color(s)" [title]="s.name" [attr.aria-label]="s.name" (click)="select.emit(s.id)">
        {{ s.name.slice(0, 1).toUpperCase() }}
      </button>
    }
    <button class="srv add" disabled [title]="i.t('voice.rail.add')" [attr.aria-label]="i.t('voice.rail.add')">＋</button>
  `,
  styles: `
    :host { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px 0; background: #1e1f22; overflow-y: auto; }
    .srv { width: 48px; height: 48px; padding: 0; border-radius: 50%; font-size: 20px; font-weight: 700; transition: border-radius 0.15s; position: relative; }
    .srv:hover, .srv.on { border-radius: 16px; }
    .srv.on::before { content: ''; position: absolute; left: -12px; top: 12px; width: 4px; height: 24px; background: #fff; border-radius: 0 4px 4px 0; }
    .srv.add { background: #313338; color: #23a559; }
    .srv:disabled { opacity: 0.5; cursor: not-allowed; }
  `,
})
export class ServerRail {
  protected readonly i = inject(I18n);
  readonly servers = input.required<VoiceServerInfo[]>();
  readonly activeId = input<string>();
  readonly select = output<string>();

  protected readonly color = (s: VoiceServerInfo) => avatarColor(s.id);
}
