import { Component, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { AudioSettingsService } from '../audio-settings.service';
import { Icon } from '../icon/icon';
import { VoiceService } from '../voice.service';

/** Vị trí neo (toạ độ viewport) mà menu bung ra; trên điện thoại bị bỏ qua vì menu thành bottom sheet. */
export interface MenuAnchor {
  x: number;
  y: number;
}

const MENU_W = 248;
const MENU_H = 290; // ước lượng cao nhất (có admin + xác nhận kick) để không tràn đáy màn hình

/** Mở menu từ một sự kiện chuột/chạm: neo vào góc dưới-trái phần tử (click) hoặc đúng con trỏ (chuột phải). */
export function anchorFrom(e: MouseEvent): MenuAnchor {
  if (e.type === 'contextmenu') return { x: e.clientX, y: e.clientY };
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
}

/**
 * Menu của MỘT thành viên trong kênh mình đang ở: âm lượng 0–400 %, đặt lại 100 %, tắt tiếng cục bộ, và (admin) mời ra.
 * Dùng chung cho sidebar và stage. Desktop: popover (position: fixed theo `anchor`, vì danh sách sidebar có overflow nên
 * absolute sẽ bị cắt). Điện thoại (≤ 700 px): bottom sheet. Đóng bằng Esc, bấm nền (backdrop trong suốt trên desktop
 * = "bấm ra ngoài"), hoặc nút ✕ trên sheet.
 */
@Component({
  selector: 'app-member-menu',
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="fixed inset-0 z-199 phone:animate-fade-in phone:bg-black/60" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <!-- Desktop: popover fixed theo left/top inline. Điện thoại: bottom sheet (!: thắng left/top inline) -->
    <div class="fixed z-200 flex w-62 animate-pop-in flex-col gap-2.5 rounded-card bg-surface-950 p-3 text-left text-text shadow-pop phone:top-auto! phone:right-0 phone:bottom-0 phone:left-0! phone:max-h-[85dvh] phone:w-auto phone:animate-sheet-up phone:gap-3.5 phone:overflow-y-auto phone:rounded-t-sheet phone:rounded-b-none phone:p-4 phone:pb-[calc(1rem+env(safe-area-inset-bottom))] phone:shadow-sheet" role="dialog" [attr.aria-label]="i.t('voice.memberMenu')" [style.left.px]="left()" [style.top.px]="top()">
      <div class="flex items-start justify-between gap-2">
        <div class="flex min-w-0 flex-col">
          <b class="truncate text-strong">{{ voice.nameOf(username()) }}</b>
          @if (voice.nameOf(username()) !== username()) {
            <span class="text-xs text-muted">{{ username() }}</span>
          }
        </div>
        <button type="button" class="icon-btn -mt-1 -mr-1 hidden phone:inline-grid" (click)="closed.emit()" [attr.aria-label]="i.t('settings.close')"><app-icon name="x" [size]="20" /></button>
      </div>
      <div class="caps text-soft">{{ i.t('voice.volume') }}: {{ pct() }}%</div>
      <input type="range" class="slider" min="0" max="400" step="5" [value]="pct()" (input)="setVol($any($event.target).value)" [attr.aria-label]="i.t('voice.volume')" />
      <div class="flex flex-wrap gap-1.5">
        <button type="button" class="btn btn-secondary btn-sm phone:px-3.5 phone:text-sm" (click)="voice.setUserVolume(username(), 1)">{{ i.t('voice.volumeReset') }}</button>
        <button type="button" class="btn btn-secondary btn-sm phone:px-3.5 phone:text-sm" [class.btn-warn]="muted()" (click)="toggleMute()">{{ muted() ? i.t('voice.unmuteForMe') : i.t('voice.muteForMe') }}</button>
      </div>
      @if (auth.admin() && username() !== auth.user()) {
        @if (confirmKick()) {
          <div class="caps text-soft">{{ i.t('voice.kick.confirm', { name: voice.nameOf(username()) }) }}</div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="btn btn-danger btn-sm phone:px-3.5 phone:text-sm" (click)="kick()">{{ i.t('voice.kick.yes') }}</button>
            <button type="button" class="btn btn-secondary btn-sm phone:px-3.5 phone:text-sm" (click)="confirmKick.set(false)">{{ i.t('stream.cancel') }}</button>
          </div>
        } @else {
          <button type="button" class="btn btn-danger btn-sm self-start phone:px-3.5 phone:text-sm" (click)="confirmKick.set(true)">{{ i.t('voice.kick') }}</button>
        }
      }
    </div>
  `,
})
export class MemberMenu {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  protected readonly auth = inject(AuthService);
  private readonly cfg = inject(AudioSettingsService);

  readonly username = input.required<string>();
  readonly anchor = input<MenuAnchor | null>(null);
  readonly closed = output<void>();

  /** Bước xác nhận kick (tránh bấm nhầm). */
  protected readonly confirmKick = signal(false);

  protected readonly left = computed(() => {
    const a = this.anchor();
    return a ? Math.max(8, Math.min(a.x, window.innerWidth - MENU_W - 8)) : 8;
  });
  protected readonly top = computed(() => {
    const a = this.anchor();
    return a ? Math.max(8, Math.min(a.y, window.innerHeight - MENU_H - 8)) : 8;
  });

  protected pct(): number {
    return Math.round(this.cfg.volumeOf(this.username()) * 100);
  }

  protected muted(): boolean {
    return this.cfg.isMutedForMe(this.username());
  }

  protected setVol(percent: string): void {
    this.voice.setUserVolume(this.username(), Number(percent) / 100);
  }

  protected toggleMute(): void {
    this.voice.setUserVolume(this.username(), this.cfg.toggleMuteTarget(this.username()));
  }

  protected kick(): void {
    this.voice.kick(this.username());
    this.closed.emit();
  }

  @HostListener('document:keydown.escape')
  protected esc(): void {
    this.closed.emit();
  }
}
