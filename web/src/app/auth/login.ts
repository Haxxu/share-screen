import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Icon } from '../voice/icon/icon';
import { I18n } from '../i18n/i18n.service';
import { AuthService, LoginError } from './auth.service';

@Component({
  selector: 'app-login',
  imports: [Icon],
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
      @if (error()) {
        <p class="m-0 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-fg" role="alert">{{ i.t('login.err.' + error()) }}</p>
      }
      <button type="submit" class="btn mt-1 py-2.5 text-base" [disabled]="busy()">{{ i.t(busy() ? 'login.busy' : 'login.submit') }}</button>
    </form>
  `,
})
export class Login {
  protected readonly i = inject(I18n);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly error = signal<LoginError | ''>('');
  protected readonly busy = signal(false);

  protected async submit(username: string, password: string): Promise<void> {
    if (!username.trim() || !password) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.login(username.trim().toLowerCase(), password);
      // Chỉ chấp nhận đường dẫn nội bộ ("/app..."), chặn open redirect kiểu "//evil.com".
      const next = this.route.snapshot.queryParamMap.get('next');
      await this.router.navigateByUrl(next && next.startsWith('/') && !next.startsWith('//') ? next : '/app');
    } catch (e) {
      this.error.set(typeof e === 'string' ? (e as LoginError) : 'GENERIC');
    } finally {
      this.busy.set(false);
    }
  }
}
