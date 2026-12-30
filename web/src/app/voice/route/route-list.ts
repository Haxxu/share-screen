import { Component, computed, inject, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon, IconName } from '../icon/icon';
import { AudioSettingsService } from '../audio-settings.service';
import { AndroidAudio, RouteId } from './android-audio.service';

export const ROUTE_ICONS: Record<RouteId, IconName> = {
  auto: 'headphones',
  'headset-phone-mic': 'headphones',
  headset: 'headset',
  speaker: 'volume',
  earpiece: 'smartphone',
};

/** Danh sách đường âm thanh (app Android), dùng chung cho Cài đặt và bottom sheet ở bảng voice. */
@Component({
  selector: 'app-route-list',
  imports: [Icon],
  host: { class: 'flex w-full flex-col gap-1' },
  template: `
    @if (audio.state(); as s) {
      <div class="flex flex-col gap-1" role="radiogroup" [attr.aria-label]="i.t('route.title')">
        @for (r of s.routes; track r.id) {
          <button type="button" role="radio" [attr.aria-checked]="s.selected === r.id" [disabled]="!r.available"
            class="focus-ring flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-default disabled:opacity-50"
            [class]="s.selected === r.id ? 'border-brand bg-surface-500 text-strong' : 'border-transparent bg-surface-800 text-text'"
            (click)="audio.select(r.id)">
            <app-icon [name]="icons[r.id]" [size]="18" />
            <span class="min-w-0 flex-1">
              <span class="block">{{ i.t('route.' + r.id) }}</span>
              @if (!r.available) {
                <span class="block text-xs text-muted">{{ i.t('route.why.' + r.why) }}</span>
              } @else if (r.device) {
                <span class="block truncate text-xs text-muted">{{ r.device }}</span>
              }
            </span>
            @if (s.active === r.id && s.selected !== r.id) {
              <span class="shrink-0 rounded-sm bg-success/20 px-1.5 text-xs font-bold text-success">{{ i.t('route.inUse') }}</span>
            }
          </button>
        }
      </div>
      @if (notes().length) {
        <div class="flex flex-col gap-1" role="status">
          @for (n of notes(); track n) {
            <p class="m-0 text-[13px] text-warn">{{ i.t(n) }}</p>
          }
        </div>
      }
      <details class="w-full text-[13px] text-muted">
        <summary class="flex min-h-11 cursor-pointer items-center">{{ i.t('route.diag') }}</summary>
        <pre class="m-0 overflow-x-auto rounded-md bg-surface-950 p-2 text-xs break-all whitespace-pre-wrap text-text">{{ diagnostics() }}</pre>
        <button type="button" class="btn mt-2 min-h-11" (click)="copy()">{{ i.t(copied() ? 'route.copied' : 'route.copy') }}</button>
      </details>
    }
  `,
})
export class RouteList {
  protected readonly i = inject(I18n);
  protected readonly audio = inject(AndroidAudio);
  private readonly cfg = inject(AudioSettingsService);
  protected readonly icons = ROUTE_ICONS;
  protected readonly copied = signal(false);

  protected readonly notes = computed(() => {
    const s = this.audio.state();
    if (!s) return [];
    const notes: string[] = [];
    if (s.reason) notes.push('route.reason.' + s.reason);
    if (s.sco === 'connecting') notes.push('route.scoConnecting');
    if (s.aec === 'off' && this.cfg.settings().aec) notes.push('route.aecOff');
    if (s.aec === 'on' && !this.cfg.settings().aec) notes.push('route.aecOn');
    return notes;
  });

  protected readonly diagnostics = computed(() => {
    const s = this.audio.state();
    if (!s) return '';
    const lines: Record<string, unknown> = { selected: s.selected, active: s.active, reason: s.reason ?? '-', sco: s.sco, echoCancellation: this.cfg.echoCancellation(), ...s.diag };
    return Object.entries(lines).map(([k, v]) => `${k}: ${v}`).join('\n');
  });

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.diagnostics());
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }
}
