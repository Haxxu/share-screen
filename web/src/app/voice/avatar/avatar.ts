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
    <div class="flex items-center justify-center rounded-full leading-none font-bold text-white transition-shadow duration-150 select-none [text-shadow:0_1px_1px_rgba(0,0,0,0.3)]" [class.shadow-avatar-sm]="!lit() && !large()" [class.shadow-avatar-lg]="!lit() && large()" [class.shadow-speaking-sm]="lit() && !large()" [class.shadow-speaking-lg]="lit() && large()" [style.background-color]="color()" [style.background-image]="sheen" [style.width.px]="size()" [style.height.px]="size()" [style.font-size.px]="size() * 0.42">
      {{ initials() }}
    </div>
    @if (deafened()) {
      <span class="absolute -right-1 -bottom-1 grid place-items-center rounded-full bg-surface-950 text-danger ring-2 ring-surface-800 shadow-badge" [style.width.px]="badgeSize()" [style.height.px]="badgeSize()" aria-label="deafened"><app-icon name="headphones-off" [size]="badgeSize() * 0.62" [stroke]="2.5" /></span>
    } @else if (muted()) {
      <span class="absolute -right-1 -bottom-1 grid place-items-center rounded-full bg-surface-950 text-danger ring-2 ring-surface-800 shadow-badge" [style.width.px]="badgeSize()" [style.height.px]="badgeSize()" aria-label="muted"><app-icon name="mic-off" [size]="badgeSize() * 0.62" [stroke]="2.5" /></span>
    }
  `,
})
export class Avatar {
  readonly username = input.required<string>();
  readonly size = input(40);
  readonly speaking = input(false);
  readonly muted = input(false);
  readonly deafened = input(false);

  /** Highlight trên-trái + bóng dưới-phải phủ lên màu nền (3D nhẹ). */
  protected readonly sheen = 'radial-gradient(circle at 30% 25%, rgba(255,255,255,0.22), rgba(255,255,255,0) 55%), linear-gradient(145deg, rgba(255,255,255,0.06), rgba(0,0,0,0.16))';
  protected readonly large = computed(() => this.size() >= 64);
  protected readonly lit = computed(() => this.speaking() && !this.muted() && !this.deafened());
  protected readonly color = computed(() => avatarColor(this.username()));
  protected readonly initials = computed(() => initialsOf(this.username()));
  protected readonly badgeSize = computed(() => Math.max(16, Math.round(this.size() * 0.32)));
}
