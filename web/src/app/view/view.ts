import { Component, DestroyRef, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { CLOSE_REPLACED, ServerMessage, SignalingService } from '../webrtc/signaling.service';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import { PeerLink, describeRoute, getSelectedRoute } from '../webrtc/webrtc';

type Phase = 'no-code' | 'joining' | 'waiting' | 'connecting' | 'watching' | 'ended';

/**
 * Định danh người xem, lưu ở localStorage → mọi tab cùng trình duyệt dùng chung một id.
 * Server dựa vào đó để "session mới thắng": mở tab thứ 2 thì tab cũ bị đóng (DESIGN #13).
 */
function getViewerId(): string {
  const key = 'viewerId';
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID().replaceAll('-', '');
    localStorage.setItem(key, id);
  }
  return id;
}

@Component({
  selector: 'app-view',
  imports: [SrcObjectDirective],
  templateUrl: './view.html',
  providers: [SignalingService],
})
export class View implements OnInit {
  /** Lấy từ URL /view/:code (withComponentInputBinding trong app.config). */
  readonly code = input<string>();

  protected readonly signaling = inject(SignalingService);
  private readonly router = inject(Router);

  protected readonly phase = signal<Phase>('joining');
  protected readonly remoteStream = signal<MediaStream | null>(null);
  protected readonly connectionState = signal<RTCPeerConnectionState | '-'>('-');
  protected readonly resolution = signal('');
  protected readonly muted = signal(true);
  protected readonly message = signal('');
  /** Đường kết nối đang dùng: host / srflx / relay (GĐ3). */
  protected readonly route = signal('');
  protected readonly replaced = computed(() => this.signaling.closeCode() === CLOSE_REPLACED);

  private peer: PeerLink | null = null;
  private iceServers: RTCIceServer[] | undefined;
  private routeTimer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m));
    inject(DestroyRef).onDestroy(() => this.closePeer());

    // Bị tab mới thay thế → phải tự đóng video ở tab này (DESIGN #13).
    // Lưu ý: KHÔNG đóng video khi WebSocket rớt vì lý do khác: server chết thì video P2P vẫn chạy (#18).
    effect(() => {
      if (this.replaced()) {
        untracked(() => {
          this.closePeer();
          this.end('Bạn đã mở phòng này ở một tab khác. Tab này đã ngắt.');
        });
      }
    });
  }

  ngOnInit(): void {
    const code = this.code();
    if (!code) {
      this.phase.set('no-code');
      return;
    }
    void this.join(code);
  }

  private async join(code: string): Promise<void> {
    try {
      await this.signaling.connect();
      this.signaling.send({ type: 'join-room', code, viewerId: getViewerId() });
    } catch (e) {
      this.end(e instanceof Error ? e.message : String(e));
    }
  }

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'joined':
        this.iceServers = msg.iceServers;
        // LIVE: sharer sẽ tự gửi offer khi nhận "viewer-joined". Mình chỉ cần đợi.
        this.phase.set(msg.state === 'LIVE' ? 'connecting' : 'waiting');
        break;
      case 'stream-started':
        this.phase.set('connecting');
        break;
      case 'offer':
        await this.acceptOffer(msg.data);
        break;
      case 'ice-candidate':
        await this.peer?.addIceCandidate(msg.data);
        break;
      case 'stream-stopped':
        this.closePeer();
        this.phase.set('waiting');
        break;
      case 'room-closed':
        this.closePeer();
        this.end('Người chia sẻ đã đóng phòng.');
        break;
      case 'error':
        this.end(`${msg.message} (${msg.code})`);
        break;
    }
  }

  private async acceptOffer(offer: RTCSessionDescriptionInit): Promise<void> {
    this.closePeer(); // offer mới (sharer bắt đầu lại) → bỏ kết nối cũ, chỉ giữ 1 peer
    const peer = new PeerLink(this.iceServers);
    this.peer = peer;
    this.phase.set('connecting');

    peer.pc.addEventListener('track', (e) => this.remoteStream.set(e.streams[0] ?? new MediaStream([e.track])));
    peer.pc.addEventListener('icecandidate', (e) => {
      // Viewer chỉ gửi cho sharer, nên không cần "to".
      if (e.candidate) this.signaling.send({ type: 'ice-candidate', data: e.candidate.toJSON() });
    });
    peer.pc.addEventListener('connectionstatechange', () => {
      this.connectionState.set(peer.pc.connectionState);
      if (peer.pc.connectionState === 'connected') {
        this.phase.set('watching');
        this.watchRoute(peer.pc);
      }
      if (peer.pc.connectionState === 'failed') {
        // ICE thử hết mọi cặp candidate mà không cặp nào thông. Nguyên nhân có thể: đổi mạng giữa chừng,
        // NAT chặn P2P mà chưa có TURN, hoặc TURN lỗi. Không đoán bừa 1 nguyên nhân (GĐ3: từng báo sai "NAT chặn").
        this.closePeer();
        this.end('Mất kết nối video (mạng vừa thay đổi, hoặc NAT chặn mà TURN không dùng được). Thử tải lại trang (F5).');
      }
    });

    await peer.setRemoteDescription(offer);
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'answer', data: peer.pc.localDescription!.toJSON() });
  }

  /** Đọc lại mỗi 5 giây: ICE có thể đổi đường giữa chừng, và RTT thay đổi. */
  private watchRoute(pc: RTCPeerConnection): void {
    clearInterval(this.routeTimer);
    const read = async () => this.route.set(describeRoute(await getSelectedRoute(pc)));
    void read();
    this.routeTimer = setInterval(() => void read(), 5000);
  }

  private closePeer(): void {
    clearInterval(this.routeTimer);
    this.route.set('');
    this.peer?.close();
    this.peer = null;
    this.remoteStream.set(null);
    this.resolution.set('');
    this.connectionState.set('-');
  }

  private end(message: string): void {
    this.message.set(message);
    this.phase.set('ended');
  }

  protected goToRoom(code: string): void {
    const trimmed = code.trim().split('/').pop();
    if (trimmed) void this.router.navigate(['/view', trimmed]); // route khác → component mới → ngOnInit join
  }

  protected onVideoResize(video: HTMLVideoElement): void {
    this.resolution.set(`${video.videoWidth}×${video.videoHeight}`);
  }
}
