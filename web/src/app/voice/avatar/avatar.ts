import { Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';

/** Bảng màu cố định (cùng tên → cùng màu ở mọi nơi, mọi máy). */
const PALETTE = ['#5865f2', '#3ba55d', '#eb459e', '#faa61a', '#ed4245', '#1abc9c', '#9b59b6', '#e67e22'];

/** Hash ổn định (FNV-1a 32 bit): không phụ thuộc thứ tự người vào hay trình duyệt. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function avatarColor(username: string): string {
  return PALETTE[hash(username) % PALETTE.length];
}

/** 1-2 chữ cái: "an" → "A", "binh_nguyen" → "BN" (tách theo _ . - và khoảng trắng). */
export function initialsOf(username: string): string {
  const parts = username.split(/[\s_.-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 1);
  return letters.toUpperCase();
}

@Component({
  selector: 'app-avatar',
  imports: [Icon],
  host: { class: 'relative inline-block shrink-0 leading-none' },
  template: `
    <!-- Vòng xanh 3px + quầng sáng mềm khi đang nói (shadow-speaking) -->
    <div class="flex items-center justify-center rounded-full leading-none font-bold text-white transition-shadow duration-150 select-none" [class.shadow-speaking]="speaking() && !muted() && !deafened()" [style.background]="color()" [style.width.px]="size()" [style.height.px]="size()" [style.font-size.px]="size() * 0.42">
      {{ initials() }}
    </div>
    @if (deafened()) {
      <span class="absolute -right-1 -bottom-1 grid place-items-center rounded-full bg-surface-950 text-danger ring-2 ring-surface-800" [style.width.px]="badgeSize()" [style.height.px]="badgeSize()" aria-label="deafened"><app-icon name="headphones-off" [size]="badgeSize() * 0.62" [stroke]="2.5" /></span>
    } @else if (muted()) {
      <span class="absolute -right-1 -bottom-1 grid place-items-center rounded-full bg-surface-950 text-danger ring-2 ring-surface-800" [style.width.px]="badgeSize()" [style.height.px]="badgeSize()" aria-label="muted"><app-icon name="mic-off" [size]="badgeSize() * 0.62" [stroke]="2.5" /></span>
    }
  `,
})
export class Avatar {
  readonly username = input.required<string>();
  readonly size = input(40);
  readonly speaking = input(false);
  readonly muted = input(false);
  readonly deafened = input(false);

  protected readonly color = computed(() => avatarColor(this.username()));
  protected readonly initials = computed(() => initialsOf(this.username()));
  protected readonly badgeSize = computed(() => Math.max(16, Math.round(this.size() * 0.32)));
}
