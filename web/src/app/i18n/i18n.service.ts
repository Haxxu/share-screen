import { Injectable, signal } from '@angular/core';
import { EN, MessageKey, VI } from './messages';

export type Lang = 'vi' | 'en';

const LANG_KEY = 'lang';
const DICTS: Record<Lang, Record<MessageKey, string>> = { vi: VI, en: EN };

function initialLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === 'vi' || saved === 'en') return saved;
  // Lần đầu: đoán theo ngôn ngữ trình duyệt
  return navigator.language?.toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

/**
 * Đa ngôn ngữ lúc CHẠY (không build 2 bản như i18n có sẵn của Angular): ngôn ngữ là một signal,
 * template gọi t(...) → đọc signal → đổi ngôn ngữ là giao diện cập nhật ngay, không tải lại trang.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  readonly lang = signal<Lang>(initialLang());

  constructor() {
    document.documentElement.lang = this.lang();
  }

  setLang(lang: Lang): void {
    this.lang.set(lang);
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
  }

  /** Dịch một khoá, thay {tham số}. Khoá không có → trả về chính khoá (dễ thấy để sửa). */
  t(key: MessageKey | string, params?: Record<string, string | number | null | undefined>): string {
    const dict = DICTS[this.lang()] as Record<string, string>;
    let text = dict[key] ?? (VI as Record<string, string>)[key] ?? key;
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.replaceAll(`{${name}}`, String(value ?? ''));
      }
    }
    return text;
  }

  /** Lỗi từ server: dịch theo MÃ lỗi; mã lạ thì dùng câu chữ server gửi. */
  error(code: string, serverMessage: string): string {
    const key = `err.${code}`;
    const dict = DICTS[this.lang()] as Record<string, string>;
    return dict[key] ?? serverMessage;
  }
}
