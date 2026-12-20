import { Component, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { AudioSettingsService } from '../audio-settings.service';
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
  host: { style: 'display: contents' },
  template: `
    <div class="backdrop" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <div class="menu" role="dialog" [attr.aria-label]="i.t('voice.memberMenu')" [style.left.px]="left()" [style.top.px]="top()">
      <div class="head">
        <div class="who">
          <b>{{ voice.nameOf(username()) }}</b>
          @if (voice.nameOf(username()) !== username()) {
            <span class="sub">{{ username() }}</span>
          }
        </div>
        <button type="button" class="x" (click)="closed.emit()" [attr.aria-label]="i.t('settings.close')">✕</button>
      </div>
      <div class="lbl">{{ i.t('voice.volume') }}: {{ pct() }}%</div>
      <input type="range" min="0" max="400" step="5" [value]="pct()" (input)="setVol($any($event.target).value)" [attr.aria-label]="i.t('voice.volume')" />
      <div class="row">
        <button type="button" class="btn" (click)="voice.setUserVolume(username(), 1)">{{ i.t('voice.volumeReset') }}</button>
        <button type="button" class="btn" [class.warn]="muted()" (click)="toggleMute()">{{ muted() ? i.t('voice.unmuteForMe') : i.t('voice.muteForMe') }}</button>
      </div>
      @if (auth.admin() && username() !== auth.user()) {
        @if (confirmKick()) {
          <div class="lbl">{{ i.t('voice.kick.confirm', { name: voice.nameOf(username()) }) }}</div>
          <div class="row">
            <button type="button" class="btn kick" (click)="kick()">{{ i.t('voice.kick.yes') }}</button>
            <button type="button" class="btn" (click)="confirmKick.set(false)">{{ i.t('stream.cancel') }}</button>
          </div>
        } @else {
          <button type="button" class="btn kick" (click)="confirmKick.set(true)">{{ i.t('voice.kick') }}</button>
        }
      }
    </div>
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; z-index: 199; }
    .menu { position: fixed; z-index: 200; width: ${MENU_W}px; background: #111214; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; text-align: left; box-shadow: 0 8px 16px rgba(0, 0, 0, 0.4); color: #dbdee1; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
    .who { display: flex; flex-direction: column; min-width: 0; }
    .who b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sub { font-size: 12px; color: #949ba4; }
    .x { display: none; background: transparent; color: #b5bac1; padding: 4px 10px; font-size: 18px; }
    .lbl { font-size: 12px; font-weight: 700; color: #b5bac1; text-transform: uppercase; }
    input[type=range] { width: 100%; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    .btn { background: #404249; padding: 4px 8px; font-size: 12px; }
    .btn.warn { background: #5c4410; color: #f0b232; }
    .btn.kick { background: #ed4245; align-self: flex-start; }

    /* Điện thoại: bottom sheet (full rộng, trượt lên, bo góc trên, cuộn nếu dài) + nền tối. !important để thắng left/top inline của desktop. */
    @media (max-width: 700px) {
      .backdrop { background: rgba(0, 0, 0, 0.6); }
      .menu { left: 0 !important; right: 0; top: auto !important; bottom: 0; width: auto; max-height: 85vh; overflow-y: auto; border-radius: 16px 16px 0 0; padding: 16px 16px calc(16px + env(safe-area-inset-bottom)); gap: 14px; animation: sheet-up 0.18s ease-out; }
      .x { display: block; min-width: 44px; min-height: 44px; }
      .btn { min-height: 44px; padding: 8px 14px; font-size: 14px; }
      input[type=range] { min-height: 32px; }
    }
    @keyframes sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
    @media (prefers-reduced-motion: reduce) { .menu { animation: none !important; } }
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
