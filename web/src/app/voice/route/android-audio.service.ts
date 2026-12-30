import { Injectable, signal } from '@angular/core';

/**
 * Cầu nối đường âm thanh của app Android (docs/ANDROID.md, hợp đồng AndroidAudio). App gắn `window.AndroidAudio`
 * cho đúng origin của server; trình duyệt và APK cũ không có → `state` mãi null, giao diện không đổi gì.
 */
declare global {
  interface Window {
    AndroidAudio?: {
      postMessage(message: string): void;
      addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
    };
  }
}

export type RouteId = 'auto' | 'headset-phone-mic' | 'headset' | 'speaker' | 'earpiece';

export interface RouteOption {
  id: RouteId;
  available: boolean;
  device?: string;
  why?: string;
}

export interface RouteState {
  type: 'state';
  selected: RouteId;
  active: RouteId;
  routes: RouteOption[];
  sco: 'off' | 'connecting' | 'on' | 'failed';
  reason?: string;
  /** Đường đang dùng ép khử echo thế nào (keep = theo cài đặt của người dùng). */
  aec: 'keep' | 'on' | 'off';
  /** "speakerphone": mở mic bằng thiết bị này để WebView không tự bật SCO. */
  mic: 'default' | 'speakerphone';
  diag?: Record<string, unknown>;
}

@Injectable({ providedIn: 'root' })
export class AndroidAudio {
  readonly state = signal<RouteState | null>(null);
  private readonly bridge = window.AndroidAudio;
  /** deviceId của mic "Speakerphone" do WebView liệt kê; chỉ có tên sau khi được cấp quyền mic. */
  private speakerphoneId = '';

  get present(): boolean {
    return !!this.bridge;
  }

  constructor() {
    if (!this.bridge) return;
    this.bridge.addEventListener('message', (e) => this.onMessage(e.data));
    this.bridge.postMessage(JSON.stringify({ type: 'get' }));
  }

  select(id: RouteId): void {
    this.bridge?.postMessage(JSON.stringify({ type: 'route', id }));
  }

  /** Gọi ngay trước getUserMedia: tìm lại id (đổi theo lần cấp quyền). */
  async prepareMic(): Promise<void> {
    if (!this.bridge) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.speakerphoneId = devices.find((d) => d.kind === 'audioinput' && d.label === 'Speakerphone')?.deviceId ?? '';
    } catch {
      this.speakerphoneId = '';
    }
  }

  /** ideal chứ không exact: không có thiết bị thì vẫn mở được mic mặc định. */
  micDevice(): MediaTrackConstraints {
    return this.state()?.mic === 'speakerphone' && this.speakerphoneId ? { deviceId: { ideal: this.speakerphoneId } } : {};
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: RouteState;
    try {
      msg = JSON.parse(data) as RouteState;
    } catch {
      return;
    }
    if (msg?.type === 'state' && Array.isArray(msg.routes)) this.state.set(msg);
  }
}
