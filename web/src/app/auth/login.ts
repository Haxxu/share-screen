import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { I18n } from '../i18n/i18n.service';
import { AuthService, LoginError } from './auth.service';

@Component({
  selector: 'app-login',
  template: `
    <form class="card" (submit)="$event.preventDefault(); submit(u.value, p.value)">
      <h1>{{ i.t('login.title') }}</h1>
      <label>{{ i.t('login.username') }}
        <input #u name="username" autocomplete="username" autocapitalize="none" spellcheck="false" autofocus />
      </label>
      <label>{{ i.t('login.password') }}
        <input #p name="password" type="password" autocomplete="current-password" />
      </label>
      @if (error()) {
        <p class="error" role="alert">{{ i.t('login.err.' + error()) }}</p>
      }
      <button type="submit" [disabled]="busy()">{{ i.t(busy() ? 'login.busy' : 'login.submit') }}</button>
    </form>
  `,
  styles: `
    :host { display: flex; min-height: 100vh; min-height: 100dvh; align-items: center; justify-content: center; background: #1e1f22; }
    .card { width: 100%; max-width: 400px; background: #313338; padding: 32px; border-radius: 8px; display: flex; flex-direction: column; gap: 16px; }
    h1 { margin: 0; font-size: 24px; text-align: center; }
    label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; font-weight: 700; text-transform: uppercase; color: #b5bac1; }
    input { background: #1e1f22; color: var(--fg); border: 0; border-radius: 4px; padding: 10px; font-size: 16px; text-transform: none; }
    input:focus { outline: 2px solid #5865f2; }
    button { background: #5865f2; padding: 11px; border-radius: 4px; }
    .error { margin: 0; }
    /* 375 px: thẻ gần full rộng, ô nhập 16 px (không bị iOS/Android tự zoom khi focus) và cao >= 44 px */
    @media (max-width: 480px) { :host { padding: 12px; } .card { padding: 20px; } input, button { min-height: 44px; font-size: 16px; } }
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
