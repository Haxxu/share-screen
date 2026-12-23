import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { I18n, Lang } from '../i18n/i18n.service';
import { Icon } from '../voice/icon/icon';

interface AndroidApp {
  available: boolean;
  sizeBytes: number | null;
  sha256: string | null;
  updatedAt: string | null;
}

function detectPlatform(): 'android' | 'ios' | 'desktop' {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  // iPad đời mới tự xưng là Mac: phân biệt bằng màn hình cảm ứng.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

/** Trang /download: tải APK của app Android (docs/ANDROID.md). Phải đăng nhập; server chặn thật, guard chỉ để dẫn đường. */
@Component({
  selector: 'app-download',
  imports: [Icon, RouterLink],
  host: { class: 'flex min-h-dvh items-center justify-center bg-surface-950 bg-[radial-gradient(ellipse_at_top,rgba(88,101,242,0.18),transparent_60%)] p-3 font-sans text-text sm:p-6' },
  template: `
    <div class="flex w-full max-w-110 animate-pop-in flex-col gap-4 rounded-xl bg-surface-700 p-5 shadow-dialog sm:p-8">
      <div class="flex justify-end gap-1" role="group" aria-label="Language">
        @for (l of langs; track l) {
          <button type="button" class="btn btn-sm focus-ring uppercase" [class.btn-ghost]="i.lang() !== l" [class.btn-secondary]="i.lang() === l" [attr.aria-pressed]="i.lang() === l" (click)="i.setLang(l)">{{ l }}</button>
        }
      </div>
      <img src="favicon.svg" alt="" width="64" height="64" class="mx-auto size-16" />
      <h1 class="m-0 text-center text-2xl font-bold text-strong">{{ i.t('download.title') }}</h1>
      <p class="m-0 text-center text-sm text-soft">{{ i.t('download.intro') }}</p>

      @if (platform === 'ios') {
        <p class="m-0 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn" role="status">{{ i.t('download.ios') }}</p>
      } @else {
        @if (platform === 'desktop') {
          <p class="m-0 rounded-md bg-surface-600 px-3 py-2 text-sm text-soft">{{ i.t('download.desktop') }}</p>
        }
        @if (failed()) {
          <p class="m-0 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-fg" role="alert">{{ i.t('download.error') }}</p>
          <button type="button" class="btn btn-secondary focus-ring" (click)="load()">{{ i.t('common.retry') }}</button>
        } @else if (!app()) {
          <p class="m-0 text-center text-sm text-muted" role="status">{{ i.t('download.loading') }}</p>
        } @else if (!app()!.available) {
          <p class="m-0 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn" role="status">{{ i.t('download.unavailable') }}</p>
        } @else {
          <!-- Nút chứ không phải <a download>: hết phiên mà bấm link đó thì trình duyệt lưu luôn nội dung lỗi 401 thành .apk. -->
          <button type="button" class="btn btn-success focus-ring min-h-14 flex-col gap-0 text-base" (click)="download()">
            <span class="inline-flex items-center gap-2"><app-icon name="download" [size]="20" /> {{ i.t('download.button') }}</span>
            <span class="text-xs font-normal">{{ i.t('download.meta', { size: size(), date: date() }) }}</span>
          </button>
        }

        <div class="flex flex-col gap-1.5">
          <span class="caps text-soft">{{ i.t('download.server') }}</span>
          <div class="flex gap-2">
            <input #addr class="field min-w-0 flex-1" readonly [value]="origin" [attr.aria-label]="i.t('download.server')" (focus)="addr.select()" />
            <button type="button" class="btn focus-ring shrink-0" (click)="copy()">{{ i.t(copied() === 'ok' ? 'share.copied' : 'download.copy') }}</button>
          </div>
          @if (copied() === 'failed') {
            <span class="text-xs text-warn" role="status">{{ i.t('download.copyFailed') }}</span>
          }
        </div>

        <div class="flex flex-col gap-1">
          <span class="caps text-soft">{{ i.t('download.stepsTitle') }}</span>
          <ol class="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
            @for (n of steps; track n) {
              <li>{{ i.t('download.step' + n) }}</li>
            }
          </ol>
        </div>

        <p class="m-0 text-[13px] text-muted">{{ i.t('download.battery') }}</p>
        <p class="m-0 text-[13px] text-muted">{{ i.t('download.requires') }}</p>

        @if (app()?.sha256; as hash) {
          <details class="text-[13px] text-muted">
            <summary class="focus-ring cursor-pointer py-1">{{ i.t('download.details') }}</summary>
            <p class="m-0 mt-1">SHA-256</p>
            <code class="font-mono text-xs break-all text-soft">{{ hash }}</code>
          </details>
        }
      }

      <a routerLink="/app" class="focus-ring text-center text-sm text-brand-light">{{ i.t('download.back') }}</a>
    </div>
  `,
})
export class Download {
  protected readonly i = inject(I18n);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly langs: Lang[] = ['vi', 'en'];
  protected readonly steps = [1, 2, 3, 4, 5, 6];
  protected readonly origin = location.origin;
  protected readonly platform = detectPlatform();

  protected readonly app = signal<AndroidApp | null>(null);
  protected readonly failed = signal(false);
  protected readonly copied = signal<'' | 'ok' | 'failed'>('');
  private readonly addr = viewChild<ElementRef<HTMLInputElement>>('addr');

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    this.app.set(null);
    await this.fetchInfo();
  }

  /** Hỏi lại server ngay trước khi tải: phiên còn không, file còn không. */
  protected async download(): Promise<void> {
    if ((await this.fetchInfo())?.available) location.assign('/download/screen-share-android.apk');
  }

  private async fetchInfo(): Promise<AndroidApp | null> {
    try {
      const res = await fetch('/api/android-app', { credentials: 'same-origin' });
      if (res.status === 401) {
        this.auth.user.set(null); // để guard không tin vào trạng thái "đã đăng nhập" cũ
        await this.router.navigate(['/login'], { queryParams: { next: '/download' } });
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = (await res.json()) as AndroidApp;
      this.failed.set(false);
      this.app.set(info);
      return info;
    } catch {
      this.failed.set(true);
      return null;
    }
  }

  protected size(): string {
    const bytes = this.app()?.sizeBytes ?? 0;
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  protected date(): string {
    const at = this.app()?.updatedAt;
    return at ? new Date(at).toLocaleDateString(this.i.lang() === 'vi' ? 'vi-VN' : 'en-GB') : '';
  }

  /** Clipboard chỉ có ở HTTPS/localhost và có thể bị từ chối: khi đó bôi đen sẵn địa chỉ để người dùng tự copy. */
  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.origin);
      this.copied.set('ok');
    } catch {
      this.addr()?.nativeElement.select();
      this.copied.set('failed');
    }
  }
}
