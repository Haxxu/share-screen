import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SignalingService, ServerMessage } from '../webrtc/signaling.service';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import { SenderStats, StatsSample, readSenderStats } from '../webrtc/stats';
import { PeerLink, describeRoute, describeTrack, getSelectedRoute, stopStream } from '../webrtc/webrtc';

/**
 * Preset chất lượng (GĐ4). maxBitrate ước lượng ~0.05–0.08 bit/pixel (DESIGN §3).
 * ⚠️ Mọi preset phải ≤ ~65% đoạn mạng hẹp nhất (download người xem ~64 Mbps → budget ~40 Mbps).
 */
export interface QualityPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  fps: number;
  maxBitrate: number;
}

export const PRESETS: QualityPreset[] = [
  { id: '1440p60', label: '1440p · 60fps', width: 2560, height: 1440, fps: 60, maxBitrate: 16_000_000 },
  { id: '1080p60', label: '1080p · 60fps', width: 1920, height: 1080, fps: 60, maxBitrate: 10_000_000 },
  { id: '1080p30', label: '1080p · 30fps', width: 1920, height: 1080, fps: 30, maxBitrate: 6_000_000 },
  { id: '720p30', label: '720p · 30fps', width: 1280, height: 720, fps: 30, maxBitrate: 3_000_000 },
];

/** motion = game/video: ưu tiên giữ fps. detail = chữ/code: ưu tiên giữ độ nét, chấp nhận giảm fps. */
export type ContentMode = 'motion' | 'detail';

const PRESET_KEY = 'sharePreset';
const MODE_KEY = 'shareMode';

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
  protected readonly presets = PRESETS;

  protected readonly roomCode = signal<string | null>(null);
  protected readonly stream = signal<MediaStream | null>(null);
  protected readonly live = signal(false);
  protected readonly trackInfo = signal<string[]>([]);
  protected readonly viewers = signal<ViewerInfo[]>([]);
  /** Số liệu getStats() theo từng viewer, cập nhật mỗi giây. */
  protected readonly stats = signal<Record<string, SenderStats>>({});
  protected readonly preset = signal<QualityPreset>(PRESETS.find((p) => p.id === localStorage.getItem(PRESET_KEY)) ?? PRESETS[0]);
  protected readonly mode = signal<ContentMode>(localStorage.getItem(MODE_KEY) === 'motion' ? 'motion' : 'detail');
  protected readonly error = signal('');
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
      this.signaling.send({ type: 'create-room' });
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'room-created':
        this.roomCode.set(msg.code);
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

  protected async choosePreset(id: string): Promise<void> {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    this.preset.set(preset);
    localStorage.setItem(PRESET_KEY, id);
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
