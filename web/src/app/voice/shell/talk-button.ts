import { Component, DestroyRef, inject, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
import { VoiceControlsService } from '../voice-controls.service';
import { VoiceService } from '../voice.service';

/**
 * Giữ để nói trên màn cảm ứng (thay phím PTT). Nguyên tắc: MỌI đường mất tay đều phải đóng mic:
 * nhấc ngón, pointercancel, mất pointer capture, cửa sổ mất focus, trang ẩn, nút bị gỡ khỏi trang.
 * Theo dõi đúng pointerId đã bấm nên ngón thứ hai bấm chỗ khác không làm gián đoạn.
 */
@Component({
  selector: 'app-talk-button',
  imports: [Icon],
  host: {
    class: 'block bg-surface-900 p-2',
    '(window:blur)': 'release(true)',
    '(document:visibilitychange)': 'onVisibility()',
  },
  template: `
    <button
      type="button"
      class="flex min-h-16 w-full touch-none items-center justify-center gap-2 rounded-xl border-2 px-3 text-base font-bold select-none [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]"
      [class]="look()"
      [attr.aria-pressed]="held()"
      (pointerdown)="down($event)"
      (pointerup)="up($event)"
      (pointercancel)="up($event)"
      (lostpointercapture)="up($event)"
      (touchstart)="$event.preventDefault()"
      (contextmenu)="$event.preventDefault()"
      (keydown)="key($event, true)"
      (keyup)="key($event, false)"
    >
      <app-icon [name]="c.micOff() || voice.receiveOnly() ? 'mic-off' : 'mic'" [size]="22" />
      {{ i.t(voice.receiveOnly() ? 'voice.talkNoMic' : c.micOff() ? 'voice.talkMuted' : held() ? 'voice.talking' : 'voice.talk') }}
    </button>
  `,
})
export class TalkButton {
  protected readonly i = inject(I18n);
  protected readonly c = inject(VoiceControlsService);
  protected readonly voice = inject(VoiceService);
  protected readonly held = signal(false);
  private pointer: number | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.release(true));
  }

  protected look(): string {
    if (this.c.micOff() || this.voice.receiveOnly()) return 'border-surface-400 bg-surface-800 text-muted';
    return this.held() ? 'border-success bg-success text-white' : 'border-surface-400 bg-surface-600 text-strong';
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0 || this.pointer !== null) return;
    e.preventDefault();
    this.pointer = e.pointerId;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* pointer đã mất: pointercancel/up vẫn tới */
    }
    this.press();
  }

  protected up(e: PointerEvent): void {
    if (e.pointerId === this.pointer) this.release(false);
  }

  /** Bàn phím (trình đọc màn hình, bàn phím ngoài): giữ Space/Enter. */
  protected key(e: KeyboardEvent, down: boolean): void {
    if (e.code !== 'Space' && e.code !== 'Enter') return;
    e.preventDefault();
    if (!down) this.release(false);
    else if (!e.repeat) this.press();
  }

  protected onVisibility(): void {
    if (document.hidden) this.release(true);
  }

  private press(): void {
    this.held.set(true);
    this.voice.setTalk(true);
  }

  protected release(immediate: boolean): void {
    this.pointer = null;
    if (!this.held()) return;
    this.held.set(false);
    this.voice.setTalk(false, immediate);
  }
}
