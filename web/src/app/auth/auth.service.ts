import { Injectable, signal } from '@angular/core';

export type LoginError = 'BAD_CREDENTIALS' | 'LOCKED' | 'NETWORK' | 'FORBIDDEN' | 'GENERIC';

/**
 * Đăng nhập bằng cookie HttpOnly do server cấp: JS KHÔNG đọc được token (chống XSS lấy cắp phiên),
 * nên ta chỉ biết "đã đăng nhập chưa" bằng cách hỏi GET /api/me.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  /** undefined = chưa hỏi server; null = chưa đăng nhập; string = tên người dùng. */
  readonly user = signal<string | null | undefined>(undefined);

  /** V5: tên hiển thị (null = chưa đặt, dùng username). Chỉ để hiển thị. */
  readonly displayName = signal<string | null>(null);
  /** V5: admin mới thấy nút "Remove from voice". Server vẫn kiểm tra lại mỗi lần kick (FORBIDDEN). */
  readonly admin = signal(false);

  /** Hỏi server phiên hiện tại. Lỗi mạng coi như chưa đăng nhập (guard sẽ đưa về /login). */
  async me(): Promise<string | null> {
    try {
      const res = await fetch('/api/me', { credentials: 'same-origin' });
      const body = res.ok ? ((await res.json()) as { username: string; displayName?: string | null; admin?: boolean }) : null;
      this.displayName.set(body?.displayName ?? null);
      this.admin.set(body?.admin === true);
      this.user.set(body?.username ?? null);
      return body?.username ?? null;
    } catch {
      this.user.set(null);
      return null;
    }
  }

  /** Lấy displayName/admin sau khi đăng nhập (login không trả về). Lỗi thì giữ mặc định, không đăng xuất. */
  private async loadProfile(): Promise<void> {
    try {
      const res = await fetch('/api/me', { credentials: 'same-origin' });
      if (!res.ok) return;
      const body = (await res.json()) as { displayName?: string | null; admin?: boolean };
      this.displayName.set(body.displayName ?? null);
      this.admin.set(body.admin === true);
    } catch {
      /* bỏ qua */
    }
  }

  /** Đặt tên hiển thị ('' = xoá, dùng lại username). Trả null nếu thành công, ngược lại mã lỗi. */
  async setDisplayName(name: string): Promise<'BAD_NAME' | 'NETWORK' | 'GENERIC' | null> {
    let res: Response;
    try {
      res = await fetch('/api/me/display-name', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: name }),
      });
    } catch {
      return 'NETWORK';
    }
    if (res.status === 400) return 'BAD_NAME';
    if (!res.ok) return 'GENERIC';
    this.displayName.set(name === '' ? null : name);
    return null;
  }

  /** Ném LoginError khi thất bại. */
  async login(username: string, password: string): Promise<void> {
    let res: Response;
    try {
      res = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      throw 'NETWORK' satisfies LoginError;
    }
    if (res.status === 401) throw 'BAD_CREDENTIALS' satisfies LoginError;
    if (res.status === 429) throw 'LOCKED' satisfies LoginError;
    if (res.status === 403) throw 'FORBIDDEN' satisfies LoginError;
    if (!res.ok) throw 'GENERIC' satisfies LoginError;
    this.user.set(username);
    await this.loadProfile();
  }

  async logout(): Promise<void> {
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      this.user.set(null);
      this.displayName.set(null);
      this.admin.set(false);
    }
  }
}
