import { Injectable, effect, signal } from '@angular/core';

export interface AudioSettings {
  /** '' = thiết bị mặc định của hệ thống. */
  inputDeviceId: string;
  outputDeviceId: string;
  aec: boolean;
  ns: boolean;
  agc: boolean;
}

const KEY = 'voice.audio.v1';
const DEFAULTS: AudioSettings = { inputDeviceId: '', outputDeviceId: '', aec: true, ns: true, agc: true };

function load(): AudioSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AudioSettings>;
    // Chỉ nhận field đúng kiểu: localStorage có thể bị sửa tay hoặc đổi phiên bản.
    return {
      inputDeviceId: typeof raw.inputDeviceId === 'string' ? raw.inputDeviceId : DEFAULTS.inputDeviceId,
      outputDeviceId: typeof raw.outputDeviceId === 'string' ? raw.outputDeviceId : DEFAULTS.outputDeviceId,
      aec: typeof raw.aec === 'boolean' ? raw.aec : DEFAULTS.aec,
      ns: typeof raw.ns === 'boolean' ? raw.ns : DEFAULTS.ns,
      agc: typeof raw.agc === 'boolean' ? raw.agc : DEFAULTS.agc,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Cài đặt âm thanh lưu theo TRÌNH DUYỆT (mỗi máy mic/loa khác nhau nên không đồng bộ qua server). */
@Injectable({ providedIn: 'root' })
export class AudioSettingsService {
  readonly settings = signal<AudioSettings>(load());

  constructor() {
    effect(() => localStorage.setItem(KEY, JSON.stringify(this.settings())));
  }

  update(patch: Partial<AudioSettings>): void {
    this.settings.update((s) => ({ ...s, ...patch }));
  }

  /** Constraint getUserMedia theo cài đặt hiện tại (dùng cho mic test, V1b dùng cho mic thật). */
  micConstraints(): MediaTrackConstraints {
    const s = this.settings();
    return {
      echoCancellation: s.aec,
      noiseSuppression: s.ns,
      autoGainControl: s.agc,
      channelCount: 1,
      ...(s.inputDeviceId ? { deviceId: { exact: s.inputDeviceId } } : {}),
    };
  }
}
