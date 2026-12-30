/**
 * Phần chụp màn hình + chất lượng dùng CHUNG cho trang /share (khách, không tài khoản) và Go Live trong kênh voice (V4).
 * Toàn hàm thuần / hằng số, rút nguyên văn từ share.ts: hai nơi cùng một cách chọn bitrate, codec, chế độ,
 * để số đo của /share (đã kiểm chứng ở GĐ4) vẫn đúng cho Go Live.
 */

/**
 * Chất lượng = ĐỘ PHÂN GIẢI × FPS, chọn độc lập (GĐ4).
 * Bitrate tự tính: pixel/giây × ~0.07 bit/pixel (DESIGN §3), tối thiểu 2 Mbps, tối đa 25 Mbps.
 * ⚠️ Trần 25 Mbps < budget ~40 Mbps (≈ 65% download ~64 Mbps của người xem).
 */
export interface Resolution {
  id: string;
  width: number;
  height: number;
}
export const RESOLUTIONS: Resolution[] = [
  { id: '1440p', width: 2560, height: 1440 },
  { id: '1080p', width: 1920, height: 1080 },
  { id: '720p', width: 1280, height: 720 },
];
/** 90fps: chỉ đạt được nếu màn hình ≥ 90Hz VÀ Chrome chịu chụp nhanh vậy, xem số thật ở panel. */
export const FRAMERATES = [30, 60, 90] as const;

const BITS_PER_PIXEL = 0.07;
const MIN_BITRATE = 2_000_000;
const MAX_BITRATE = 25_000_000;

export function bitrateFor(r: Resolution, fps: number): number {
  const raw = r.width * r.height * fps * BITS_PER_PIXEL;
  return Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, Math.round(raw / 500_000) * 500_000));
}

/** motion = game/video: ưu tiên giữ fps. detail = chữ/code: ưu tiên giữ độ nét, chấp nhận giảm fps. */
export type ContentMode = 'motion' | 'detail';

/**
 * Codec (GĐ4 phần 2). VP8 là mặc định của Chrome nhưng thường chỉ encode bằng CPU (libvpx).
 * H.264 / AV1 có thể encode bằng CARD ĐỒ HOẠ (hardware) → CPU nhẹ, giữ được 1440p60.
 * 'auto' = để Chrome tự chọn (thường VP8).
 */
export type CodecChoice = 'auto' | 'H264' | 'AV1' | 'VP9' | 'VP8';
export const CODEC_CHOICES: CodecChoice[] = ['auto', 'H264', 'AV1', 'VP9', 'VP8'];

/** Trần bitrate âm thanh (Opus): 128 kbps = chất lượng nhạc, thay cho ~32 kbps mặc định dành cho giọng nói. */
export const AUDIO_BITRATE = 128_000;

/** Chỉ hiện codec mà trình duyệt này encode được. */
export function supportedCodecChoices(): CodecChoice[] {
  const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
  return CODEC_CHOICES.filter((c) => c === 'auto' || codecs.some((x) => x.mimeType === `video/${c}`));
}

export interface QualityPreset {
  width: number;
  height: number;
  fps: number;
  maxBitrate: number;
}

export function presetOf(r: Resolution, fps: number): QualityPreset {
  return { width: r.width, height: r.height, fps, maxBitrate: bitrateFor(r, fps) };
}

export function videoConstraints(p: QualityPreset): MediaTrackConstraints {
  // max: màn hình nhỏ hơn preset thì giữ nguyên, lớn hơn thì Chrome thu nhỏ (giữ tỉ lệ).
  return { width: { max: p.width }, height: { max: p.height }, frameRate: { ideal: p.fps, max: p.fps } };
}

/** Ràng buộc `restrictOwnAudio` (Screen Capture spec) chưa có trong lib.dom của TypeScript → mở rộng hẹp tại chỗ. */
type WithRestrictOwnAudio<T> = T & { restrictOwnAudio?: boolean };

/** Trình duyệt này có biết ràng buộc restrictOwnAudio không (Chrome mới). Không biết thì Chrome lặng lẽ bỏ qua. */
export function isRestrictOwnAudioSupported(): boolean {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() as WithRestrictOwnAudio<MediaTrackSupportedConstraints> | undefined;
  return !!supported?.restrictOwnAudio;
}

/** Sau khi chụp: track âm thanh có THẬT SỰ đang loại tiếng của chính tab này không (undefined = Chrome không báo = coi như không). */
export function isOwnAudioRestricted(track: MediaStreamTrack | undefined): boolean {
  if (!track) return false;
  return (track.getSettings() as WithRestrictOwnAudio<MediaTrackSettings>).restrictOwnAudio === true;
}

export interface DisplayMediaExtras {
  /**
   * Go Live: kênh voice được phát bởi CHÍNH tab đang chụp → share cả màn hình/cửa sổ kèm âm thanh hệ thống sẽ dính
   * giọng mọi người → người xem nghe vọng. restrictOwnAudio bảo Chrome loại âm thanh do chính tài liệu này phát ra
   * khỏi luồng âm thanh chụp được. Trang /share (khách) KHÔNG bật: ở đó không có kênh voice nên giữ y nguyên như cũ.
   */
  restrictOwnAudio?: boolean;
}

/** Tuỳ chọn getDisplayMedia (kèm giải thích từng cờ âm thanh) — y hệt trang Share. */
export function displayMediaOptions(p: QualityPreset, extras: DisplayMediaExtras = {}): DisplayMediaStreamOptions {
  const audio: WithRestrictOwnAudio<MediaTrackConstraints> = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  // Chỉ thêm khoá khi được yêu cầu: trang /share gọi với đúng tập khoá như trước.
  if (extras.restrictOwnAudio) audio.restrictOwnAudio = true;
  return {
    video: videoConstraints(p),
    audio,
    // Chọn CỬA SỔ → xin âm thanh của RIÊNG cửa sổ đó (Chrome 141+), không phải cả hệ thống
    // (cả hệ thống = dính giọng Discord → người xem nghe vọng). Chỉ là GỢI Ý: Chrome có thể bỏ qua
    // trên một số nền tảng → app vẫn kiểm tra lại nguồn âm thanh thật (audioSource) và cảnh báo.
    windowAudio: 'window',
    // Chọn CẢ MÀN HÌNH → vẫn cho phép âm thanh hệ thống (không có lựa chọn nào khác).
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    monitorTypeSurfaces: 'include',
  } as DisplayMediaStreamOptions;
}

/**
 * Nguồn âm thanh đang gửi. Đoán từ LOẠI thứ đang share (displaySurface), vì Chrome không cho biết trực tiếp:
 *  - browser (một tab)        → chỉ tiếng của tab đó
 *  - monitor / window + audio → âm thanh TOÀN HỆ THỐNG: có cả giọng người khác phát ra từ Discord
 *    → người xem nghe lại giọng mình (echo). Lỗi bạn bè gặp thật khi dùng.
 */
export type AudioSource = 'none' | 'tab' | 'window' | 'system' | 'unknown';

export function detectAudioSource(hasAudio: boolean, surface: string | undefined, audioTrackLabel: string): AudioSource {
  if (!hasAudio) return 'none';
  if (surface === 'browser') return 'tab';
  if (surface === 'monitor') return 'system';
  if (surface === 'window') {
    // Cửa sổ: Chrome có thể đã cho âm thanh RIÊNG cửa sổ (windowAudio) hoặc lùi về âm thanh hệ thống.
    // Không có API báo thẳng → đoán theo tên track: track hệ thống trên Windows thường tên "System Audio".
    return /system/i.test(audioTrackLabel) ? 'system' : 'window';
  }
  return 'unknown';
}

/**
 * Sắp codec mong muốn lên ĐẦU danh sách, giữ nguyên các codec còn lại phía sau
 * (để vẫn có đường lùi nếu bên xem không giải mã được, và giữ rtx/red/ulpfec cho chống mất gói).
 * Phải gọi TRƯỚC khi tạo offer.
 */
export function preferCodec(pc: RTCPeerConnection, choice: CodecChoice): void {
  if (choice === 'auto') return;
  const transceiver = pc.getTransceivers().find((t) => t.sender.track?.kind === 'video');
  const all = RTCRtpSender.getCapabilities('video')?.codecs;
  if (!transceiver || !all) return;
  const mime = `video/${choice}`;
  const preferred = all.filter((c) => c.mimeType === mime);
  if (!preferred.length) return;
  transceiver.setCodecPreferences([...preferred, ...all.filter((c) => c.mimeType !== mime)]);
}

/** Giới hạn riêng của MỘT người xem (Go Live, AD10). Không truyền = đúng preset, không co, không tạm dừng. */
export interface EncodingOverride {
  maxBitrate: number;
  maxFps: number;
  scaleDownBy: number;
  /** false = ngừng gửi hình (âm thanh không đụng tới). */
  active: boolean;
}

/** Trần bitrate/fps + chiến lược hạ chất lượng theo preset và chế độ hiện tại. */
export async function applyEncodingLimits(pc: RTCPeerConnection, preset: QualityPreset, mode: ContentMode, limits?: EncodingOverride): Promise<void> {
  const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
  if (!sender) return;
  const params = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
  if (!params.encodings?.length) return; // chưa negotiate xong
  params.encodings[0].maxBitrate = limits?.maxBitrate ?? preset.maxBitrate;
  params.encodings[0].maxFramerate = limits?.maxFps ?? preset.fps;
  if (limits) {
    params.encodings[0].scaleResolutionDownBy = limits.scaleDownBy;
    params.encodings[0].active = limits.active;
  }
  // Mạng/CPU không đủ thì hy sinh cái gì: Game → giữ fps, giảm độ nét. Chữ → giữ độ nét, giảm fps (DESIGN #4).
  params.degradationPreference = mode === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
  await sender.setParameters(params);
  await applyAudioBitrate(pc);
}

/**
 * Âm thanh: WebRTC mặc định cho Opus khoảng 32 kbps, tối ưu cho GIỌNG NÓI (giống Discord call).
 * Với nhạc/game thì nghe "mỏng", nhòe. Nâng trần lên 128 kbps (chất lượng nhạc); chỉ ~0.13 Mbps,
 * không đáng kể so với video 7–23 Mbps. Dùng setParameters (API chuẩn), KHÔNG sửa SDP bằng tay.
 */
export async function applyAudioBitrate(pc: RTCPeerConnection): Promise<void> {
  const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  params.encodings[0].maxBitrate = AUDIO_BITRATE;
  try {
    await sender.setParameters(params);
  } catch (e) {
    console.warn('Không đặt được bitrate âm thanh', e);
  }
}
