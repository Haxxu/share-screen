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

  /** Hỏi server phiên hiện tại. Lỗi mạng coi như chưa đăng nhập (guard sẽ đưa về /login). */
  async me(): Promise<string | null> {
    try {
      const res = await fetch('/api/me', { credentials: 'same-origin' });
      const name = res.ok ? ((await res.json()) as { username: string }).username : null;
      this.user.set(name);
      return name;
    } catch {
      this.user.set(null);
      return null;
    }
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
  }

  async logout(): Promise<void> {
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      this.user.set(null);
    }
  }
}
