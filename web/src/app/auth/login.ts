import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IN_ANDROID_APP } from '../download/in-app';
import { Icon } from '../voice/icon/icon';
import { I18n } from '../i18n/i18n.service';
import { AuthService, LoginError } from './auth.service';
import { safeNext } from './safe-next';

@Component({
  selector: 'app-login',
  imports: [Icon, RouterLink],
  host: { class: 'flex min-h-dvh items-center justify-center bg-surface-950 bg-[radial-gradient(ellipse_at_top,rgba(88,101,242,0.18),transparent_60%)] p-3 font-sans text-text sm:p-6' },
  template: `
    <form class="flex w-full max-w-100 animate-pop-in flex-col gap-4 rounded-xl bg-surface-700 p-5 shadow-dialog sm:p-8" (submit)="$event.preventDefault(); submit(u.value, p.value)">
      <div class="mx-auto grid size-12 place-items-center rounded-full bg-brand text-white"><app-icon name="headphones" [size]="26" /></div>
      <h1 class="m-0 text-center text-2xl font-bold text-strong">{{ i.t('login.title') }}</h1>
      <label class="caps flex flex-col gap-1.5 text-soft">{{ i.t('login.username') }}
        <input #u class="field py-2.5 text-base" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" autofocus />
      </label>
      <label class="caps flex flex-col gap-1.5 text-soft">{{ i.t('login.password') }}
        <input #p class="field py-2.5 text-base" name="password" type="password" autocomplete="current-password" />
      </label>
      @if (forDownload()) {
        <p class="m-0 rounded-md bg-surface-600 px-3 py-2 text-center text-sm text-soft" role="status">{{ i.t('download.loginFirst') }}</p>
      }
      @if (error()) {
        <p class="m-0 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-fg" role="alert">{{ i.t('login.err.' + error()) }}</p>
      }
      <button type="submit" class="btn mt-1 py-2.5 text-base" [disabled]="busy()">{{ i.t(busy() ? 'login.busy' : 'login.submit') }}</button>
      @if (!inApp && !forDownload()) {
        <a routerLink="/download" class="focus-ring text-center text-sm text-brand-light">{{ i.t('download.link') }}</a>
      }
    </form>
  `,
})
export class Login {
  protected readonly i = inject(I18n);
  protected readonly inApp = IN_ANDROID_APP;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  /** Bị chuyển về đây từ /download: nói rõ vì sao phải đăng nhập. */
  protected readonly forDownload = computed(() => this.query().get('next') === '/download');

  protected readonly error = signal<LoginError | ''>('');
  protected readonly busy = signal(false);

  protected async submit(username: string, password: string): Promise<void> {
    if (!username.trim() || !password) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.login(username.trim().toLowerCase(), password);
      await this.router.navigateByUrl(safeNext(this.query().get('next')));
    } catch (e) {
      this.error.set(typeof e === 'string' ? (e as LoginError) : 'GENERIC');
    } finally {
      this.busy.set(false);
    }
  }
}
