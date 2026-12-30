import { Injectable, effect, inject, signal } from '@angular/core';
import { AndroidAudio } from './route/android-audio.service';

export interface AudioSettings {
  /** '' = thiết bị mặc định của hệ thống. */
  inputDeviceId: string;
  outputDeviceId: string;
  aec: boolean;
  ns: boolean;
  agc: boolean;
  /** Chế độ nhập (VD15): false = Voice Activity (như Discord), true = Push to Talk. */
  pushToTalk: boolean;
  /** Voice Activity: true = tự xác định ngưỡng theo mức ồn nền, false = dùng sensitivityDb. */
  autoSensitivity: boolean;
  /** Ngưỡng thủ công (dBFS, -60..0): mic chỉ phát khi to hơn mức này. */
  sensitivityDb: number;
  /** KeyboardEvent.code (không phụ thuộc bố cục bàn phím), mặc định phím ` (Backquote). */
  pttKey: string;
  /** Giữ mic mở thêm bấy nhiêu ms sau khi nhả phím (0..2000). */
  pttReleaseMs: number;
  /** V5: tiếng chuông nhẹ khi có người vào/rời kênh mình đang ở. */
  joinSounds: boolean;
}

const KEY = 'voice.audio.v1';
const VOLUMES_KEY = 'voice.volumes.v1';
const DEFAULTS: AudioSettings = {
  inputDeviceId: '',
  outputDeviceId: '',
  aec: true,
  ns: true,
  agc: true,
  pushToTalk: false,
  autoSensitivity: true,
  sensitivityDb: -45,
  pttKey: 'Backquote',
  pttReleaseMs: 20,
  joinSounds: true,
};

const num = (v: unknown, min: number, max: number, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;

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
      pushToTalk: typeof raw.pushToTalk === 'boolean' ? raw.pushToTalk : DEFAULTS.pushToTalk,
      autoSensitivity: typeof raw.autoSensitivity === 'boolean' ? raw.autoSensitivity : DEFAULTS.autoSensitivity,
      sensitivityDb: num(raw.sensitivityDb, -60, 0, DEFAULTS.sensitivityDb),
      pttKey: typeof raw.pttKey === 'string' && raw.pttKey ? raw.pttKey : DEFAULTS.pttKey,
      pttReleaseMs: num(raw.pttReleaseMs, 0, 2000, DEFAULTS.pttReleaseMs),
      joinSounds: typeof raw.joinSounds === 'boolean' ? raw.joinSounds : DEFAULTS.joinSounds,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function loadVolumes(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(VOLUMES_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) out[k] = num(v, 0, 4, 1);
    return out;
  } catch {
    return {};
  }
}

/** Cài đặt âm thanh lưu theo TRÌNH DUYỆT (mỗi máy mic/loa khác nhau nên không đồng bộ qua server). */
@Injectable({ providedIn: 'root' })
export class AudioSettingsService {
  readonly settings = signal<AudioSettings>(load());
  /** Âm lượng riêng cho từng người (0..4, 1 = 100 %), khoá theo username. Mặc định 1 thì không lưu. */
  readonly volumes = signal<Record<string, number>>(loadVolumes());
  /**
   * Đang bắt phím PTT trong Settings: bộ lắng nghe PTT phải bỏ qua, nếu không phím vừa bấm để gán
   * cũng làm mic mở.
   */
  readonly recordingKey = signal(false);
  /** App Android: đường âm thanh do app chọn (AD19), lựa chọn thiết bị của trình duyệt không dùng. */
  private readonly app = inject(AndroidAudio);

  constructor() {
    effect(() => localStorage.setItem(KEY, JSON.stringify(this.settings())));
    effect(() => localStorage.setItem(VOLUMES_KEY, JSON.stringify(this.volumes())));
  }

  update(patch: Partial<AudioSettings>): void {
    this.settings.update((s) => ({ ...s, ...patch }));
  }

  volumeOf(username: string): number {
    return this.volumes()[username] ?? 1;
  }

  setVolume(username: string, v: number): void {
    const value = num(v, 0, 4, 1);
    this.volumes.update((m) => {
      const next = { ...m };
      if (value === 1) delete next[username];
      else next[username] = value;
      return next;
    });
  }

  /** Âm lượng trước khi "Tắt tiếng với tôi", để bật lại đúng mức cũ (chỉ giữ trong phiên: reload thì về 100 %). */
  private readonly beforeMute = new Map<string, number>();

  /** Âm lượng 0 = đang tắt tiếng cục bộ (kéo thanh về 0 cũng tính, giống Discord). */
  isMutedForMe(username: string): boolean {
    return this.volumeOf(username) === 0;
  }

  /** Giá trị mới để đặt cho `username` khi bật/tắt "mute for me"; caller đặt qua VoiceService.setUserVolume để áp vào audio đang chạy. */
  toggleMuteTarget(username: string): number {
    const cur = this.volumeOf(username);
    if (cur === 0) return this.beforeMute.get(username) || 1;
    this.beforeMute.set(username, cur);
    return 0;
  }

  /** Khử echo thực dùng: đường âm thanh của app Android có thể phải ép bật/tắt (AD21). */
  echoCancellation(): boolean {
    const forced = this.app.state()?.aec;
    return forced === 'on' ? true : forced === 'off' ? false : this.settings().aec;
  }

  /** Đổi chuỗi này = phải mở lại mic. */
  micKey(): string {
    const s = this.settings();
    return `${this.app.present ? '' : s.inputDeviceId}|${this.echoCancellation()}|${s.ns}|${s.agc}`;
  }

  outputId(): string {
    return this.app.present ? '' : this.settings().outputDeviceId;
  }

  prepareMic(): Promise<void> {
    return this.app.prepareMic();
  }

  /** Constraint getUserMedia theo cài đặt hiện tại. `withDevice=false` khi thiết bị đã lưu không còn cắm. */
  micConstraints(withDevice = true): MediaTrackConstraints {
    const s = this.settings();
    return {
      echoCancellation: this.echoCancellation(),
      noiseSuppression: s.ns,
      autoGainControl: s.agc,
      channelCount: 1,
      ...(this.app.present ? this.app.micDevice() : withDevice && s.inputDeviceId ? { deviceId: { exact: s.inputDeviceId } } : {}),
    };
  }
}
