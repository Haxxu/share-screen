import { Component, inject, input, output } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { avatarColor } from '../avatar/avatar';
import { Icon } from '../icon/icon';
import { VoiceServerInfo } from '../voice-protocol';

/** Cột trái: mỗi server một icon tròn. Nút "＋" tắt cho tới khi có DB để tạo server (VOICE.md §6). */
@Component({
  selector: 'app-server-rail',
  imports: [Icon],
  host: { class: 'flex flex-col items-center gap-2 overflow-y-auto bg-surface-950 py-3' },
  template: `
    @for (s of servers(); track s.id) {
      <button class="group relative size-12 shrink-0 cursor-pointer rounded-full p-0 text-xl font-bold text-white transition-[border-radius,transform] duration-150 hover:rounded-2xl focus-visible:rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-light active:translate-y-px phone:size-11" [class.rounded-2xl]="s.id === activeId()" [style.background]="color(s)" [title]="s.name" [attr.aria-label]="s.name" [attr.aria-current]="s.id === activeId() ? 'true' : null" (click)="select.emit(s.id)">
        {{ s.name.slice(0, 1).toUpperCase() }}
        <!-- Vạch trắng bên trái: cao khi đang chọn, thấp khi hover -->
        <span class="pointer-events-none absolute top-1/2 -left-3 w-1 -translate-y-1/2 rounded-r bg-white transition-[height] duration-150 phone:-left-2" [class]="s.id === activeId() ? 'h-8' : 'h-0 group-hover:h-5'"></span>
      </button>
    }
    <span class="my-0.5 h-0.5 w-8 rounded-full bg-surface-700"></span>
    <button class="grid size-12 shrink-0 place-items-center rounded-full bg-surface-700 p-0 text-success transition-colors duration-150 hover:rounded-2xl disabled:cursor-not-allowed disabled:opacity-50 phone:size-11" disabled [title]="i.t('voice.rail.add')" [attr.aria-label]="i.t('voice.rail.add')">
      <app-icon name="plus" [size]="22" />
    </button>
  `,
})
export class ServerRail {
  protected readonly i = inject(I18n);
  readonly servers = input.required<VoiceServerInfo[]>();
  readonly activeId = input<string>();
  readonly select = output<string>();

  protected readonly color = (s: VoiceServerInfo) => avatarColor(s.id);
}
