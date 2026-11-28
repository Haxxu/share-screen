import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MAX_RECONNECT_ATTEMPTS, SignalingService, ServerMessage } from '../webrtc/signaling.service';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import { I18n } from '../i18n/i18n.service';
import { SenderStats, StatsSample, readSenderStats } from '../webrtc/stats';
import { PeerLink, describeRoute, describeTrack, getSelectedRoute, stopStream } from '../webrtc/webrtc';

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
const CODEC_CHOICES: CodecChoice[] = ['auto', 'H264', 'AV1', 'VP9', 'VP8'];

const RES_KEY = 'shareResolution';
const FPS_KEY = 'shareFps';
const MODE_KEY = 'shareMode';
const CODEC_KEY = 'shareCodec';
/** Trần bitrate âm thanh (Opus): 128 kbps = chất lượng nhạc, thay cho ~32 kbps mặc định dành cho giọng nói. */
const AUDIO_BITRATE = 128_000;
/** Có gửi âm thanh cho người xem không (nhớ cho lần sau). */
const AUDIO_KEY = 'shareAudio';

/**
 * Nguồn âm thanh đang gửi. Đoán từ LOẠI thứ đang share (displaySurface), vì Chrome không cho biết trực tiếp:
 *  - browser (một tab)        → chỉ tiếng của tab đó
 *  - monitor / window + audio → âm thanh TOÀN HỆ THỐNG: có cả giọng người khác phát ra từ Discord
 *    → người xem nghe lại giọng mình (echo). Lỗi bạn bè gặp thật khi dùng.
 */
export type AudioSource = 'none' | 'tab' | 'window' | 'system' | 'unknown';
/** sessionStorage: chỉ nhớ trong TAB này, đóng tab là quên (khác localStorage nhớ mãi). */
const PASSWORD_KEY = 'sharePassword';
/** Phòng đang giữ (code + ownerToken), sessionStorage: F5 vẫn còn → lấy lại đúng phòng cũ (GĐ6). */
const ROOM_KEY = 'shareRoom';
/** "disconnected" quá thời gian này mới ICE restart. */
const DISCONNECT_GRACE_MS = 5_000;
const MAX_ICE_RESTARTS = 2;

function loadSavedRoom(): { code: string; ownerToken: string } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(ROOM_KEY) ?? 'null');
    return v?.code && v?.ownerToken ? v : null;
  } catch {
    return null;
  }
}

interface ViewerInfo {
  id: string;
  state: RTCPeerConnectionState | 'waiting' | 'restarting';
  route?: string;
}

@Component({
  selector: 'app-share',
  imports: [SrcObjectDirective],
  templateUrl: './share.html',
  // Mỗi trang Share có 1 WebSocket riêng, sống và chết cùng component.
  providers: [SignalingService],
})
export class Share {
  protected readonly signaling = inject(SignalingService);
  protected readonly i = inject(I18n);
  protected readonly maxAttempts = MAX_RECONNECT_ATTEMPTS;
  protected readonly resolutions = RESOLUTIONS;
  protected readonly framerates = FRAMERATES;
  protected readonly bitrateFor = bitrateFor;

  protected readonly roomCode = signal<string | null>(null);
  protected readonly stream = signal<MediaStream | null>(null);
  protected readonly live = signal(false);
  protected readonly trackInfo = signal<string[]>([]);
  protected readonly viewers = signal<ViewerInfo[]>([]);
  /** Số liệu getStats() theo từng viewer, cập nhật mỗi giây. */
  protected readonly stats = signal<Record<string, SenderStats>>({});
  protected readonly resolution = signal<Resolution>(RESOLUTIONS.find((r) => r.id === localStorage.getItem(RES_KEY)) ?? RESOLUTIONS[0]);
  protected readonly fps = signal<number>(FRAMERATES.find((f) => String(f) === localStorage.getItem(FPS_KEY)) ?? 60);
  /** Cấu hình đang dùng = độ phân giải × fps, bitrate tự tính. */
  protected readonly preset = computed(() => {
    const r = this.resolution();
    const fps = this.fps();
    return { width: r.width, height: r.height, fps, maxBitrate: bitrateFor(r, fps) };
  });
  protected readonly mode = signal<ContentMode>(localStorage.getItem(MODE_KEY) === 'motion' ? 'motion' : 'detail');
  protected readonly codec = signal<CodecChoice>((localStorage.getItem(CODEC_KEY) as CodecChoice) ?? 'auto');
  /** Chỉ hiện codec mà trình duyệt này encode được. */
  protected readonly codecChoices = CODEC_CHOICES.filter(
    (c) => c === 'auto' || (RTCRtpSender.getCapabilities('video')?.codecs ?? []).some((x) => x.mimeType === `video/${c}`),
  );
  protected readonly error = signal('');
  /** Server yêu cầu mật khẩu (GĐ5) → hiện ô nhập, ẩn phần còn lại. */
  protected readonly needPassword = signal(false);
  protected readonly passwordError = signal('');
  private pendingPassword: string | null = null;
  protected readonly copied = signal(false);
  protected readonly hasAudio = computed(() => (this.stream()?.getAudioTracks().length ?? 0) > 0);
  /** Loại thứ đang share: browser (tab) / window / monitor. Cập nhật mỗi giây vì có thể đổi giữa chừng. */
  protected readonly surface = signal<string | undefined>(undefined);
  protected readonly audioSource = computed<AudioSource>(() => {
    if (!this.hasAudio()) return 'none';
    const s = this.surface();
    if (s === 'browser') return 'tab';
    if (s === 'monitor') return 'system';
    if (s === 'window') {
      // Cửa sổ: Chrome có thể đã cho âm thanh RIÊNG cửa sổ (windowAudio) hoặc lùi về âm thanh hệ thống.
      // Không có API báo thẳng → đoán theo tên track: track hệ thống trên Windows thường tên "System Audio".
      const label = this.stream()?.getAudioTracks()[0]?.label ?? '';
      return /system/i.test(label) ? 'system' : 'window';
    }
    return 'unknown';
  });
  /** Gửi âm thanh hay không. Tắt bằng track.enabled = false: người xem nhận im lặng ngay, KHÔNG cần kết nối lại. */
  protected readonly sendAudio = signal(localStorage.getItem(AUDIO_KEY) !== 'off');
  /** Người xem đang dùng điện thoại (do trang View báo lên). */
  protected readonly mobileViewers = signal<ReadonlySet<string>>(new Set());
  /**
   * Gợi ý cấu hình nhẹ khi có người xem dùng điện thoại mà cấu hình đang nặng:
   * 1440p hoặc codec không phải H264. Nhiều điện thoại KHÔNG có chip giải mã VP8/VP9/AV1 → giải mã bằng CPU,
   * nóng máy, Android giết tab ("tab tự đóng" bạn bè gặp thật). H264 thì gần như máy nào cũng giải mã phần cứng.
   */
  protected readonly mobileHint = computed(
    () =>
      [...this.mobileViewers()].some((id) => this.present.has(id) || this.viewers().some((v) => v.id === id)) &&
      (this.resolution().id === '1440p' || this.fps() > 60 || this.codec() !== 'H264'),
  );
  /** Mở trang Share bằng localhost thì link mời cũng là localhost → bạn bè không mở được. */
  protected readonly isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
  protected readonly viewLink = computed(() => {
    const code = this.roomCode();
    return code ? `${location.origin}/view/${code}` : '';
  });

  /** Mỗi viewer một RTCPeerConnection. Map vì sau này có thể >1 viewer (maxViewers là config). */
  private readonly peers = new Map<string, PeerLink>();
  private readonly samples = new Map<string, StatsSample>();
  /** Viewer đang có mặt trong phòng (theo server). Khác với peers: peer có thể còn chạy dù WebSocket viewer rớt. */
  private readonly present = new Set<string>();
  private readonly restarts = new Map<string, number>();
  private readonly disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private genCounter = 0;
  /** STUN + TURN (credential ngắn hạn) do server cấp khi tạo phòng. */
  private iceServers: RTCIceServer[] | undefined;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m));

    // Vòng lặp getStats mỗi giây. PHẢI huỷ khi rời trang (mục "Review gì" GĐ4), nếu không
    // interval vẫn chạy mãi trên peer đã đóng → rò bộ nhớ và CPU.
    const statsTimer = setInterval(() => {
      this.refreshSurface();
      void this.pollStats();
    }, 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(statsTimer);
      this.stopSharing(false);
    });

    // GĐ6: mỗi lần WebSocket nối được (lần đầu hoặc nối lại) → xưng danh lại với server.
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(() => this.identify(sessionStorage.getItem(PASSWORD_KEY)));
    this.signaling.start();
  }

  /**
   * Đã có phòng (lưu trong sessionStorage: F5 vẫn còn, tab khác thì không) → resume-room để LẤY LẠI
   * đúng phòng đó, link người xem không đổi. Chưa có → tạo phòng mới.
   */
  private identify(password: string | null): void {
    this.pendingPassword = password;
    const saved = loadSavedRoom();
    const pw = password ? { password } : {};
    if (saved) {
      this.signaling.send({ type: 'resume-room', code: saved.code, ownerToken: saved.ownerToken, ...pw });
    } else {
      this.signaling.send({ type: 'create-room', ...pw });
    }
  }

  protected submitPassword(password: string): void {
    if (!password) return;
    this.passwordError.set('');
    this.identify(password);
  }

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'room-created':
        this.roomCode.set(msg.code);
        this.needPassword.set(false);
        if (this.pendingPassword) sessionStorage.setItem(PASSWORD_KEY, this.pendingPassword);
        sessionStorage.setItem(ROOM_KEY, JSON.stringify({ code: msg.code, ownerToken: msg.ownerToken }));
        this.iceServers = msg.iceServers;
        // Lấy lại phòng sau F5: stream cũ đã mất (getDisplayMedia cần người bấm lại) → báo viewer về "chờ".
        if (msg.resumed && !this.live()) this.signaling.send({ type: 'stream-stopped' });
        break;
      case 'viewer-joined': {
        this.present.add(msg.viewerId);
        this.mobileViewers.update((s) => {
          const next = new Set(s);
          if (msg.mobile) next.add(msg.viewerId);
          else next.delete(msg.viewerId);
          return next;
        });
        const peer = this.peers.get(msg.viewerId);
        const healthy = peer?.pc.connectionState === 'connected';
        this.upsertViewer(msg.viewerId, healthy ? 'connected' : 'waiting');
        // Viewer chỉ nối lại WebSocket, video vẫn chạy tốt ở cả 2 đầu → giữ nguyên, không tạo kết nối mới.
        if (msg.connected && healthy) break;
        // Đang live → gửi offer. Chưa live → đợi bấm "Bắt đầu" (sharer luôn là bên tạo offer, D8).
        if (this.live()) await this.offerTo(msg.viewerId);
        break;
      }
      case 'viewer-left': {
        this.present.delete(msg.viewerId);
        // WebSocket của viewer rớt nhưng P2P có thể vẫn chạy (mạng chập chờn, tunnel chập) → giữ video.
        // Nếu viewer thật sự đã đi, peer sẽ tự chuyển sang failed → onPeerState dọn dẹp.
        if (this.peers.get(msg.viewerId)?.pc.connectionState === 'connected') break;
        this.closePeer(msg.viewerId);
        this.viewers.update((list) => list.filter((v) => v.id !== msg.viewerId));
        break;
      }
      case 'answer': {
        const peer = this.peers.get(msg.from);
        // gen khác = answer của kết nối CŨ đã bỏ → bỏ qua, không áp nhầm vào kết nối mới (chữ Đúp).
        if (!peer || msg.data.gen !== peer.gen || peer.pc.signalingState !== 'have-local-offer') return;
        await peer.setRemoteDescription(msg.data);
        await this.applyEncodingLimits(peer.pc);
        break;
      }
      case 'ice-candidate': {
        const peer = this.peers.get(msg.from);
        if (!peer || msg.data.gen !== peer.gen) return;
        await peer.addIceCandidate(msg.data).catch((e) => console.warn('addIceCandidate', e));
        break;
      }
      case 'error':
        if (msg.code.startsWith('AUTH_')) {
          sessionStorage.removeItem(PASSWORD_KEY);
          this.needPassword.set(true);
          this.passwordError.set(msg.code === 'AUTH_REQUIRED' ? '' : this.i.error(msg.code, msg.message));
          return;
        }
        if (msg.code === 'RESUME_DENIED') {
          // Không lấy lại được phòng cũ → tạo phòng mới (link mới).
          sessionStorage.removeItem(ROOM_KEY);
          this.roomCode.set(null);
          this.identify(this.pendingPassword);
          return;
        }
        // Gửi cho viewer vừa rời phòng: bình thường, không phải lỗi người dùng cần thấy.
        if (msg.code === 'NO_TARGET') return;
        this.error.set(this.i.error(msg.code, msg.message));
        break;
    }
  }

  /** Bước 1: chọn màn hình + xem preview, CHƯA gửi cho ai (DESIGN #21). */
  protected async pickScreen(): Promise<void> {
    this.error.set('');
    try {
      const options = {
        video: this.videoConstraints(),
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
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
      const stream = await navigator.mediaDevices.getDisplayMedia(options);
      const video = stream.getVideoTracks()[0];
      // Bấm "Dừng chia sẻ" trên thanh của Chrome → dừng stream (phòng vẫn giữ).
      video?.addEventListener('ended', () => this.stopSharing());
      if (video) video.contentHint = this.mode();
      this.stream.set(stream);
      this.trackInfo.set(stream.getTracks().map(describeTrack));
      this.refreshSurface();
      this.applyAudioEnabled();
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotAllowedError') return; // người dùng bấm Huỷ
      this.error.set(String(e));
    }
  }

  protected toggleAudio(): void {
    this.sendAudio.update((on) => !on);
    localStorage.setItem(AUDIO_KEY, this.sendAudio() ? 'on' : 'off');
    this.applyAudioEnabled();
  }

  private applyAudioEnabled(): void {
    for (const track of this.stream()?.getAudioTracks() ?? []) track.enabled = this.sendAudio();
  }

  /**
   * Đọc lại loại thứ đang share. Người share có thể bấm "Chia sẻ thẻ này" trên thanh của Chrome để đổi nguồn
   * giữa chừng (surfaceSwitching), mà không có sự kiện nào báo → kiểm tra định kỳ.
   */
  private refreshSurface(): void {
    const video = this.stream()?.getVideoTracks()[0];
    const surface = video?.getSettings().displaySurface;
    if (surface !== this.surface()) {
      this.surface.set(surface);
      if (this.stream()) this.trackInfo.set(this.stream()!.getTracks().map(describeTrack));
    }
  }

  /** Bước 2: bắt đầu phát cho mọi viewer đang chờ. */
  protected async startSharing(): Promise<void> {
    if (!this.stream() || this.live()) return; // bấm 2 lần không tạo thêm kết nối (#14)
    this.live.set(true);
    this.signaling.send({ type: 'stream-started' });
    for (const id of this.present) {
      await this.offerTo(id);
    }
  }

  /** Dừng phát: đóng mọi peer, tắt quyền share. Phòng VẪN còn, viewer quay về "đang chờ" (#20). */
  protected stopSharing(notify = true): void {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    stopStream(this.stream());
    this.stream.set(null);
    this.trackInfo.set([]);
    this.surface.set(undefined);
    if (this.live() && notify) this.signaling.send({ type: 'stream-stopped' });
    this.live.set(false);
    this.viewers.update((list) => list.map((v) => ({ ...v, state: 'waiting' as const })));
  }

  // ------------------------------------------------------------------ chất lượng

  protected async chooseResolution(r: Resolution): Promise<void> {
    this.resolution.set(r);
    localStorage.setItem(RES_KEY, r.id);
    await this.applyQuality();
  }

  protected async chooseFps(fps: number): Promise<void> {
    this.fps.set(fps);
    localStorage.setItem(FPS_KEY, String(fps));
    await this.applyQuality();
  }

  protected async chooseMode(mode: ContentMode): Promise<void> {
    this.mode.set(mode);
    localStorage.setItem(MODE_KEY, mode);
    await this.applyQuality();
  }

  /**
   * Đổi chất lượng KHI ĐANG PHÁT, không cần kết nối lại (không renegotiate SDP):
   *  - applyConstraints: đổi độ phân giải/fps ngay ở nguồn capture
   *  - contentHint: gợi ý cho encoder nội dung là chuyển động hay chữ
   *  - setParameters: đổi trần bitrate/fps và chiến lược hạ chất lượng trên từng sender
   */
  private async applyQuality(): Promise<void> {
    const video = this.stream()?.getVideoTracks()[0];
    if (!video) return;
    this.error.set('');
    try {
      video.contentHint = this.mode();
      await video.applyConstraints(this.videoConstraints());
      this.trackInfo.set(this.stream()!.getTracks().map(describeTrack));
      for (const peer of this.peers.values()) await this.applyEncodingLimits(peer.pc);
    } catch (e) {
      this.error.set(this.i.t('share.qualityError', { e: e instanceof Error ? e.message : String(e) }));
    }
  }

  /**
   * Đổi codec KHÁC đổi preset: codec được hai bên THOẢ THUẬN trong SDP (offer/answer).
   * Nên phải renegotiate. Cách đơn giản nhất: tạo lại kết nối cho từng viewer
   * (người xem thấy video khựng ~1 giây). Không chỉnh SDP bằng tay (mục "Review gì" GĐ4).
   */
  protected async chooseCodec(codec: CodecChoice): Promise<void> {
    if (codec === this.codec()) return;
    this.codec.set(codec);
    localStorage.setItem(CODEC_KEY, codec);
    if (!this.live()) return;
    for (const id of [...this.peers.keys()]) {
      await this.offerTo(id);
    }
  }

  /**
   * Sắp codec mong muốn lên ĐẦU danh sách, giữ nguyên các codec còn lại phía sau
   * (để vẫn có đường lùi nếu bên xem không giải mã được, và giữ rtx/red/ulpfec cho chống mất gói).
   * Phải gọi TRƯỚC khi tạo offer.
   */
  private preferCodec(pc: RTCPeerConnection): void {
    const choice = this.codec();
    if (choice === 'auto') return;
    const transceiver = pc.getTransceivers().find((t) => t.sender.track?.kind === 'video');
    const all = RTCRtpSender.getCapabilities('video')?.codecs;
    if (!transceiver || !all) return;
    const mime = `video/${choice}`;
    const preferred = all.filter((c) => c.mimeType === mime);
    if (!preferred.length) return;
    transceiver.setCodecPreferences([...preferred, ...all.filter((c) => c.mimeType !== mime)]);
  }

  private videoConstraints(): MediaTrackConstraints {
    const p = this.preset();
    // max: màn hình nhỏ hơn preset thì giữ nguyên, lớn hơn thì Chrome thu nhỏ (giữ tỉ lệ).
    return { width: { max: p.width }, height: { max: p.height }, frameRate: { ideal: p.fps, max: p.fps } };
  }

  /** Trần bitrate/fps + chiến lược hạ chất lượng theo preset và chế độ hiện tại. */
  private async applyEncodingLimits(pc: RTCPeerConnection): Promise<void> {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender) return;
    const params = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
    if (!params.encodings?.length) return; // chưa negotiate xong
    params.encodings[0].maxBitrate = this.preset().maxBitrate;
    params.encodings[0].maxFramerate = this.preset().fps;
    // Mạng/CPU không đủ thì hy sinh cái gì: Game → giữ fps, giảm độ nét. Chữ → giữ độ nét, giảm fps (DESIGN #4).
    params.degradationPreference = this.mode() === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
    await sender.setParameters(params);
    await this.applyAudioBitrate(pc);
  }

  /**
   * Âm thanh: WebRTC mặc định cho Opus khoảng 32 kbps, tối ưu cho GIỌNG NÓI (giống Discord call).
   * Với nhạc/game thì nghe "mỏng", nhòe. Nâng trần lên 128 kbps (chất lượng nhạc); chỉ ~0.13 Mbps,
   * không đáng kể so với video 7–23 Mbps. Dùng setParameters (API chuẩn), KHÔNG sửa SDP bằng tay.
   */
  private async applyAudioBitrate(pc: RTCPeerConnection): Promise<void> {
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

  // ------------------------------------------------------------------ monitor

  private async pollStats(): Promise<void> {
    if (!this.peers.size) {
      if (Object.keys(this.stats()).length) this.stats.set({});
      return;
    }
    const next: Record<string, SenderStats> = {};
    for (const [id, peer] of this.peers) {
      if (peer.pc.connectionState !== 'connected') continue;
      const result = await readSenderStats(peer.pc, this.samples.get(id));
      if (!result) continue;
      this.samples.set(id, result.sample);
      next[id] = result.stats;
    }
    this.stats.set(next);
  }

  // ------------------------------------------------------------------ peer

  private async offerTo(viewerId: string): Promise<void> {
    const stream = this.stream();
    if (!stream) return;
    // Luôn đóng kết nối cũ TRƯỚC khi tạo mới: không bao giờ để 2 peer cho cùng 1 viewer (mục "Review gì" GĐ6).
    this.closePeer(viewerId);

    const peer = new PeerLink(this.iceServers, ++this.genCounter);
    this.peers.set(viewerId, peer);
    peer.pc.addEventListener('icecandidate', (e) => {
      // Trickle ICE: có candidate nào gửi ngay candidate đó (GĐ1 thì đợi gom đủ).
      if (e.candidate) {
        this.signaling.send({ type: 'ice-candidate', to: viewerId, data: { ...e.candidate.toJSON(), gen: peer.gen } });
      }
    });
    peer.pc.addEventListener('connectionstatechange', () => void this.onPeerState(viewerId, peer));

    for (const track of stream.getTracks()) peer.pc.addTrack(track, stream);
    this.preferCodec(peer.pc);
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'offer', to: viewerId, data: { ...peer.pc.localDescription!.toJSON(), gen: peer.gen } });
  }

  /**
   * State machine của một kết nối (GĐ6):
   *   connected ──mạng chập──▶ disconnected ──(5 s chưa tự hồi)──▶ ICE restart
   *                                │                                     │
   *                                └──────────────▶ failed ──────────────┘ (tối đa 2 lần)
   *   ICE restart: giữ NGUYÊN kết nối, chỉ thử lại đường mạng (vd người xem vừa đổi Wi-Fi).
   *   Hết lượt → đóng hẳn; viewer sẽ tự nối lại từ đầu (WebSocket + join) → sharer tạo kết nối mới.
   */
  private async onPeerState(viewerId: string, peer: PeerLink): Promise<void> {
    if (this.peers.get(viewerId) !== peer) return; // sự kiện của kết nối cũ đã bỏ
    const state = peer.pc.connectionState;
    this.upsertViewer(viewerId, state);
    clearTimeout(this.disconnectTimers.get(viewerId));

    if (state === 'connected') {
      this.restarts.delete(viewerId);
      this.upsertViewer(viewerId, 'connected', describeRoute(await getSelectedRoute(peer.pc), (k) => this.i.t(k)));
    } else if (state === 'disconnected') {
      // "disconnected" thường tự hồi trong vài giây (mất vài gói). Đợi một chút rồi mới can thiệp.
      this.disconnectTimers.set(viewerId, setTimeout(() => void this.restartIce(viewerId, peer), DISCONNECT_GRACE_MS));
    } else if (state === 'failed') {
      await this.restartIce(viewerId, peer);
    }
  }

  private async restartIce(viewerId: string, peer: PeerLink): Promise<void> {
    if (this.peers.get(viewerId) !== peer || peer.pc.connectionState === 'connected') return;
    // Viewer đã rời phòng (đóng tab) → không cố nối lại nữa, dọn luôn.
    if (!this.present.has(viewerId)) {
      this.closePeer(viewerId);
      this.viewers.update((list) => list.filter((v) => v.id !== viewerId));
      return;
    }
    const n = (this.restarts.get(viewerId) ?? 0) + 1;
    if (n > MAX_ICE_RESTARTS) {
      // Retry có giới hạn. Đóng hẳn, chờ viewer nối lại từ đầu.
      this.closePeer(viewerId);
      this.upsertViewer(viewerId, 'failed');
      return;
    }
    if (peer.pc.signalingState !== 'stable') return; // đang chờ answer của lần trước
    this.restarts.set(viewerId, n);
    this.upsertViewer(viewerId, 'restarting');
    peer.pc.restartIce(); // lần tạo offer kế tiếp sẽ có ufrag/pwd ICE mới → hai bên thu thập lại đường đi
    await peer.pc.setLocalDescription();
    this.signaling.send({
      type: 'offer',
      to: viewerId,
      data: { ...peer.pc.localDescription!.toJSON(), gen: peer.gen, iceRestart: true },
    });
  }

  private closePeer(viewerId: string): void {
    this.peers.get(viewerId)?.close();
    this.peers.delete(viewerId);
    this.samples.delete(viewerId);
    this.restarts.delete(viewerId);
    clearTimeout(this.disconnectTimers.get(viewerId));
    this.disconnectTimers.delete(viewerId);
  }

  private upsertViewer(id: string, state: ViewerInfo['state'], route?: string): void {
    this.viewers.update((list) =>
      list.some((v) => v.id === id)
        ? list.map((v) => (v.id === id ? { id, state, route: route ?? (state === 'connected' ? v.route : undefined) } : v))
        : [...list, { id, state, route }],
    );
  }

  /**
   * Mời một người xem ra (vd: lạ mặt chiếm slot). Server đóng kết nối của họ với mã 4004, trang của họ
   * KHÔNG tự nối lại. Nếu họ có link + mật khẩu thì vẫn vào lại được bằng tay → muốn chặn hẳn: đổi mật khẩu.
   */
  protected kickViewer(viewerId: string): void {
    if (!confirm(this.i.t('share.kickConfirm'))) return;
    this.signaling.send({ type: 'kick-viewer', viewerId });
    this.present.delete(viewerId);
    this.closePeer(viewerId);
    this.viewers.update((list) => list.filter((v) => v.id !== viewerId));
  }

  /**
   * Một nút cho cấu hình hợp điện thoại: 1080p, tối đa 60 fps, H264.
   * Đổi độ phân giải/fps không làm người xem bị ngắt; đổi codec thì khựng ~1 giây (phải kết nối lại).
   */
  protected async applyMobileFriendly(): Promise<void> {
    const r1080 = RESOLUTIONS.find((r) => r.id === '1080p')!;
    if (this.resolution().id === '1440p') await this.chooseResolution(r1080);
    if (this.fps() > 60) await this.chooseFps(60);
    if (this.codec() !== 'H264' && this.codecChoices.includes('H264')) await this.chooseCodec('H264');
  }

  protected isMobile(viewerId: string): boolean {
    return this.mobileViewers().has(viewerId);
  }

  protected async copyLink(): Promise<void> {
    await navigator.clipboard.writeText(this.viewLink());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }
}
