import { Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { I18n, Lang } from './i18n/i18n.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
})
export class App {
  protected readonly i = inject(I18n);
  protected readonly langs: { id: Lang; label: string }[] = [
    { id: 'vi', label: 'VI' },
    { id: 'en', label: 'EN' },
  ];

  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );

  /** Trang toàn màn hình kiểu Discord (/app, /login, /download): không hiện thanh nav của Share/View. */
  protected readonly fullscreen = computed(() => /^\/(app|login|download)(\/|\?|$)/.test(this.url()));

  constructor() {
    // Tiêu đề tab theo trang + ngôn ngữ: đổi ngôn ngữ hay chuyển trang đều cập nhật.
    effect(() => {
      const url = this.url();
      const key = url.startsWith('/view') ? 'view.title' : url.startsWith('/download') ? 'download.title' : this.fullscreen() ? 'voice.title' : 'share.title';
      document.title = `${this.i.t(key)} · Screen Share`;
    });
  }
}
