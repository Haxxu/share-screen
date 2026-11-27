import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SignalingService, ServerMessage } from '../webrtc/signaling.service';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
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
/** sessionStorage: chỉ nhớ trong TAB này, đóng tab là quên (khác localStorage nhớ mãi). */
const PASSWORD_KEY = 'sharePassword';

interface ViewerInfo {
  id: string;
  state: RTCPeerConnectionState | 'waiting';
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
  /** Mở trang Share bằng localhost thì link mời cũng là localhost → bạn bè không mở được. */
  protected readonly isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
  protected readonly viewLink = computed(() => {
    const code = this.roomCode();
    return code ? `${location.origin}/view/${code}` : '';
  });

  /** Mỗi viewer một RTCPeerConnection. Map vì sau này có thể >1 viewer (maxViewers là config). */
  private readonly peers = new Map<string, PeerLink>();
  private readonly samples = new Map<string, StatsSample>();
  /** STUN + TURN (credential ngắn hạn) do server cấp khi tạo phòng. */
  private iceServers: RTCIceServer[] | undefined;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m));

    // Vòng lặp getStats mỗi giây. PHẢI huỷ khi rời trang (mục "Review gì" GĐ4), nếu không
    // interval vẫn chạy mãi trên peer đã đóng → rò bộ nhớ và CPU.
    const statsTimer = setInterval(() => void this.pollStats(), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(statsTimer);
      this.stopSharing(false);
    });
    void this.openRoom();
  }

  private async openRoom(): Promise<void> {
    try {
      await this.signaling.connect();
      this.requestRoom(sessionStorage.getItem(PASSWORD_KEY));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  /** Gửi create-room, kèm mật khẩu nếu có. Server mới là nơi quyết định đúng/sai. */
  private requestRoom(password: string | null): void {
    this.pendingPassword = password;
    this.signaling.send({ type: 'create-room', ...(password ? { password } : {}) });
  }

  protected submitPassword(password: string): void {
    if (!password) return;
    this.passwordError.set('');
    this.requestRoom(password);
  }

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'room-created':
        this.roomCode.set(msg.code);
        this.needPassword.set(false);
        if (this.pendingPassword) sessionStorage.setItem(PASSWORD_KEY, this.pendingPassword);
        this.iceServers = msg.iceServers;
        break;
      case 'viewer-joined':
        this.upsertViewer(msg.viewerId, 'waiting');
        // Đang live → gửi offer ngay. Chưa live → đợi bấm "Bắt đầu" (sharer luôn là bên tạo offer, D8).
        if (this.live()) await this.offerTo(msg.viewerId);
        break;
      case 'viewer-left':
        this.closePeer(msg.viewerId);
        this.viewers.update((list) => list.filter((v) => v.id !== msg.viewerId));
        break;
      case 'answer': {
        const peer = this.peers.get(msg.from);
        if (!peer) return;
        await peer.setRemoteDescription(msg.data);
        await this.applyEncodingLimits(peer.pc);
        break;
      }
      case 'ice-candidate':
        await this.peers.get(msg.from)?.addIceCandidate(msg.data);
        break;
      case 'error':
        if (msg.code.startsWith('AUTH_')) {
          sessionStorage.removeItem(PASSWORD_KEY);
          this.needPassword.set(true);
          this.passwordError.set(msg.code === 'AUTH_REQUIRED' ? '' : msg.message);
          return;
        }
        this.error.set(`${msg.code}: ${msg.message}`);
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
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotAllowedError') return; // người dùng bấm Huỷ
      this.error.set(String(e));
    }
  }

  /** Bước 2: bắt đầu phát cho mọi viewer đang chờ. */
  protected async startSharing(): Promise<void> {
    if (!this.stream() || this.live()) return; // bấm 2 lần không tạo thêm kết nối (#14)
    this.live.set(true);
    this.signaling.send({ type: 'stream-started' });
    for (const v of this.viewers()) {
      await this.offerTo(v.id);
    }
  }

  /** Dừng phát: đóng mọi peer, tắt quyền share. Phòng VẪN còn, viewer quay về "đang chờ" (#20). */
  protected stopSharing(notify = true): void {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    stopStream(this.stream());
    this.stream.set(null);
    this.trackInfo.set([]);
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
      this.error.set(`Không đổi được chất lượng: ${e instanceof Error ? e.message : e}`);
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
    this.closePeer(viewerId); // viewer vào lại (F5) → bỏ kết nối cũ, không để 2 kết nối song song

    const peer = new PeerLink(this.iceServers);
    this.peers.set(viewerId, peer);
    peer.pc.addEventListener('icecandidate', (e) => {
      // Trickle ICE: có candidate nào gửi ngay candidate đó (GĐ1 thì đợi gom đủ).
      if (e.candidate) this.signaling.send({ type: 'ice-candidate', to: viewerId, data: e.candidate.toJSON() });
    });
    peer.pc.addEventListener('connectionstatechange', async () => {
      this.upsertViewer(viewerId, peer.pc.connectionState);
      if (peer.pc.connectionState === 'connected') {
        this.upsertViewer(viewerId, 'connected', describeRoute(await getSelectedRoute(peer.pc)));
      }
    });

    for (const track of stream.getTracks()) peer.pc.addTrack(track, stream);
    this.preferCodec(peer.pc);
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'offer', to: viewerId, data: peer.pc.localDescription!.toJSON() });
  }

  private closePeer(viewerId: string): void {
    this.peers.get(viewerId)?.close();
    this.peers.delete(viewerId);
    this.samples.delete(viewerId);
  }

  private upsertViewer(id: string, state: ViewerInfo['state'], route?: string): void {
    this.viewers.update((list) =>
      list.some((v) => v.id === id)
        ? list.map((v) => (v.id === id ? { id, state, route: route ?? (state === 'connected' ? v.route : undefined) } : v))
        : [...list, { id, state, route }],
    );
  }

  protected async copyLink(): Promise<void> {
    await navigator.clipboard.writeText(this.viewLink());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }
}
