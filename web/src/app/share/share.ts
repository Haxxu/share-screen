import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SignalingService, ServerMessage } from '../webrtc/signaling.service';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import { PeerLink, describeRoute, describeTrack, getSelectedRoute, stopStream } from '../webrtc/webrtc';

const MAX_VIDEO_BITRATE = 15_000_000; // 15 Mbps. ⚠️ Qua internet phải ≤ 65% đoạn hẹp nhất (DESIGN §3)
const MAX_FRAMERATE = 60;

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

  protected readonly roomCode = signal<string | null>(null);
  protected readonly stream = signal<MediaStream | null>(null);
  protected readonly live = signal(false);
  protected readonly trackInfo = signal<string[]>([]);
  protected readonly viewers = signal<ViewerInfo[]>([]);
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
  /** STUN + TURN (credential ngắn hạn) do server cấp khi tạo phòng. */
  private iceServers: RTCIceServer[] | undefined;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m));
    inject(DestroyRef).onDestroy(() => this.stopSharing(false));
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
        video: { frameRate: { ideal: 60 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'include',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
      } as DisplayMediaStreamOptions;
      const stream = await navigator.mediaDevices.getDisplayMedia(options);
      // Bấm "Dừng chia sẻ" trên thanh của Chrome → dừng stream (phòng vẫn giữ).
      stream.getVideoTracks()[0]?.addEventListener('ended', () => this.stopSharing());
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
  }

  private upsertViewer(id: string, state: ViewerInfo['state'], route?: string): void {
    this.viewers.update((list) =>
      list.some((v) => v.id === id)
        ? list.map((v) => (v.id === id ? { id, state, route: route ?? (state === 'connected' ? v.route : undefined) } : v))
        : [...list, { id, state, route }],
    );
  }

  /** Nâng trần bitrate mặc định ~2.5 Mbps (xem measurements.md). GĐ4 sẽ chuyển thành cấu hình. */
  private async applyEncodingLimits(pc: RTCPeerConnection): Promise<void> {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender) return;
    const params = sender.getParameters();
    if (!params.encodings?.length) return;
    params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
    params.encodings[0].maxFramerate = MAX_FRAMERATE;
    await sender.setParameters(params);
  }

  protected async copyLink(): Promise<void> {
    await navigator.clipboard.writeText(this.viewLink());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }
}
