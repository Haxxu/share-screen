/**
 * Trang quay lại sau khi đăng nhập (?next=). Chỉ nhận đúng vài đường dẫn của mình, mọi thứ khác → /app.
 * Danh sách cho phép chặt hơn "bắt đầu bằng /": "//evil.com" và "/\evil.com" cũng bắt đầu bằng "/".
 */
export function safeNext(next: string | null): string {
  return next && /^\/(download|app(\/[A-Za-z0-9_-]+)?)$/.test(next) ? next : '/app';
}
