import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { VoiceService } from './voice.service';

/**
 * MỘT đường đăng xuất duy nhất cho menu tài khoản và hộp Settings (hai nơi hành xử y hệt nhau).
 * Tách khỏi AuthService vì AuthService không nên biết VoiceService (tránh phụ thuộc vòng, auth là lớp thấp hơn).
 *
 * KHÔNG providedIn 'root': VoiceService chỉ được provide ở cấp Shell, service cấp root không inject được nó
 * (NG0201 → menu tài khoản không hiện). Provide cạnh VoiceService trong Shell.
 */
@Injectable()
export class LogoutService {
  private readonly auth = inject(AuthService);
  private readonly voice = inject(VoiceService);
  private readonly router = inject(Router);

  /**
   * Thứ tự quan trọng: rời voice TRƯỚC (cần phiên còn hợp lệ để gửi `voice-leave`, tắt mic, đóng peer; stream dừng theo
   * effect khi channelId về null), rồi mới xoá cookie phiên, cuối cùng về /login.
   */
  async logoutEverywhere(): Promise<void> {
    this.voice.leave();
    await this.auth.logout();
    await this.router.navigate(['/login']);
  }
}
