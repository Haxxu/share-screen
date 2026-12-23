import { AfterViewInit, Component, ElementRef, HostListener, inject, input, output, signal, viewChild } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { IN_ANDROID_APP } from '../../download/in-app';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
import { LogoutService } from '../logout.service';
import { VoiceService } from '../voice.service';

/**
 * Menu tài khoản mở từ avatar/tên ở đáy sidebar. Desktop: popover `fixed` bung LÊN TRÊN panel (neo theo đáy viewport vì
 * panel nằm sát đáy; absolute sẽ bị sidebar overflow cắt, giống MemberMenu). Điện thoại (≤ 700 px): bottom sheet.
 * Đóng bằng Esc hoặc bấm nền; UserPanel trả focus về nút mở.
 */
@Component({
  selector: 'app-account-menu',
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="fixed inset-0 z-199 phone:animate-fade-in phone:bg-black/60" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <div class="fixed z-200 flex w-62 animate-pop-in flex-col gap-1 rounded-card bg-surface-950 p-2 text-left text-text shadow-pop motion-reduce:animate-none phone:top-auto! phone:right-0 phone:bottom-0! phone:left-0! phone:w-auto phone:animate-sheet-up phone:rounded-t-sheet phone:rounded-b-none phone:p-3 phone:pb-[calc(0.75rem+env(safe-area-inset-bottom))] phone:shadow-sheet" role="menu" [attr.aria-label]="i.t('account.menu')" [style.left.px]="left()" [style.bottom.px]="bottom()">
      <div class="flex min-w-0 flex-col px-2 py-1.5">
        <b class="truncate text-strong">{{ voice.nameOf(username()) }}</b>
        @if (voice.nameOf(username()) !== username()) {
          <span class="truncate text-xs text-muted">{{ username() }}</span>
        }
      </div>
      <div class="my-0.5 h-px bg-surface-500" role="separator"></div>
      @if (confirming()) {
        <p class="m-0 px-2 py-1.5 text-[13px] text-text">{{ i.t('account.logoutInCall') }}</p>
        <div class="flex flex-wrap gap-1.5 px-2 pb-1">
          <button #firstItem type="button" role="menuitem" class="btn btn-danger btn-sm focus-ring phone:px-3.5 phone:text-sm" (click)="doLogout()">{{ i.t('account.logoutYes') }}</button>
          <button type="button" role="menuitem" class="btn btn-secondary btn-sm focus-ring phone:px-3.5 phone:text-sm" (click)="confirming.set(false)">{{ i.t('stream.cancel') }}</button>
        </div>
      } @else {
        <button #firstItem type="button" role="menuitem" class="btn btn-ghost focus-ring w-full justify-start gap-2 text-left phone:min-h-11" (click)="edit.emit()"><app-icon name="settings" [size]="18" /> {{ i.t('account.edit') }}</button>
        @if (!inApp) {
          <!-- Mở tab mới: đang trong cuộc gọi mà chuyển trang cùng tab thì mất giao diện kênh. -->
          <a role="menuitem" class="btn btn-ghost focus-ring w-full justify-start gap-2 text-left no-underline phone:min-h-11" href="/download" target="_blank" rel="noopener" (click)="closed.emit()"><app-icon name="download" [size]="18" /> {{ i.t('download.link') }}</a>
        }
        <button type="button" role="menuitem" class="btn btn-ghost focus-ring w-full justify-start gap-2 text-left text-danger-fg! phone:min-h-11" (click)="onLogout()"><app-icon name="log-out" [size]="18" /> {{ i.t('settings.logout') }}</button>
      }
    </div>
  `,
})
export class AccountMenu implements AfterViewInit {
  protected readonly i = inject(I18n);
  protected readonly inApp = IN_ANDROID_APP;
  protected readonly voice = inject(VoiceService);
  private readonly auth = inject(AuthService);
  private readonly session = inject(LogoutService);

  /** Toạ độ viewport: x = mép trái nút mở, bottom = khoảng cách từ đáy viewport tới đỉnh nút (menu mọc lên trên). */
  readonly anchor = input<{ x: number; bottom: number } | null>(null);
  readonly closed = output<void>();
  readonly edit = output<void>();

  /** Đang ở kênh voice thì hỏi lại trước khi đăng xuất (đăng xuất cắt cuộc gọi). */
  protected readonly confirming = signal(false);
  private readonly firstItem = viewChild<ElementRef<HTMLButtonElement>>('firstItem');

  protected username(): string {
    return this.auth.user() ?? '?';
  }
  protected left(): number {
    return Math.max(8, Math.min(this.anchor()?.x ?? 8, window.innerWidth - 248 - 8));
  }
  protected bottom(): number {
    return this.anchor()?.bottom ?? 8;
  }

  ngAfterViewInit(): void {
    this.firstItem()?.nativeElement.focus(); // bàn phím dùng được ngay; focus trả về nút mở khi đóng (UserPanel)
  }

  protected onLogout(): void {
    if (this.voice.channelId()) this.confirming.set(true);
    else void this.doLogout();
  }

  protected async doLogout(): Promise<void> {
    this.closed.emit();
    await this.session.logoutEverywhere();
  }

  @HostListener('document:keydown.escape')
  protected esc(): void {
    this.closed.emit();
  }
}
