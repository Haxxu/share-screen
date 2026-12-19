import { Injectable, computed, signal } from '@angular/core';

/**
 * Trạng thái bật/tắt mic và tai nghe, giống Discord. V1b sẽ nối với track thật và gửi voice-state.
 *  - Tắt tai nghe (deafen) cũng tắt mic.
 *  - Bật lại tai nghe thì mic về đúng trạng thái trước khi deafen.
 *  - Bấm mic khi đang deafen = bật cả hai (Discord làm vậy).
 */
@Injectable({ providedIn: 'root' })
export class VoiceControlsService {
  /** Người dùng chủ động tắt mic. */
  readonly micMuted = signal(false);
  readonly deafened = signal(false);
  /** Mic có THỰC SỰ tắt không (tắt tay hoặc do deafen): UI và track đọc cái này. */
  readonly micOff = computed(() => this.micMuted() || this.deafened());

  private mutedBeforeDeafen = false;

  toggleMute(): void {
    if (this.deafened()) {
      this.deafened.set(false);
      this.micMuted.set(false);
      return;
    }
    this.micMuted.update((m) => !m);
  }

  toggleDeafen(): void {
    if (this.deafened()) {
      this.deafened.set(false);
      this.micMuted.set(this.mutedBeforeDeafen);
    } else {
      this.mutedBeforeDeafen = this.micMuted();
      this.deafened.set(true);
    }
  }
}
