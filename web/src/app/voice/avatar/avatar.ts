import { Component, computed, input } from '@angular/core';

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
  template: `
    <div class="circle" [class.speaking]="speaking() && !muted() && !deafened()" [style.background]="color()" [style.width.px]="size()" [style.height.px]="size()" [style.font-size.px]="size() * 0.42">
      {{ initials() }}
    </div>
    @if (deafened()) {
      <span class="badge" aria-label="deafened">🎧</span>
    } @else if (muted()) {
      <span class="badge" aria-label="muted">🎙</span>
    }
  `,
  styles: `
    :host { position: relative; display: inline-block; line-height: 0; flex: none; }
    .circle { border-radius: 50%; display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; line-height: 1; user-select: none; box-shadow: 0 0 0 0 transparent; transition: box-shadow 0.12s; }
    /* Vòng xanh 3px + quầng sáng mềm khi đang nói */
    .circle.speaking { box-shadow: 0 0 0 3px #23a559, 0 0 12px 3px rgba(35, 165, 89, 0.55); }
    .badge { position: absolute; right: -4px; bottom: -4px; width: 16px; height: 16px; border-radius: 50%; background: #1e1f22; font-size: 9px; line-height: 16px; text-align: center; color: #ed4245; }
    .badge::after { content: ''; position: absolute; left: 3px; right: 3px; top: 50%; height: 2px; background: #ed4245; transform: rotate(-45deg); }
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
}
