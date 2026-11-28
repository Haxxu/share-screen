import { Component, DestroyRef, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  CLOSE_KICKED,
  CLOSE_REPLACED,
  CLOSE_TOO_MANY_ATTEMPTS,
  MAX_RECONNECT_ATTEMPTS,
  ServerMessage,
  SignalDescription,
  SignalingService,
} from '../webrtc/signaling.service';
import { LivePlayer } from './live-player/live-player';
import { I18n } from '../i18n/i18n.service';

/**
 * Một thông báo hiển thị: lưu KHOÁ dịch (không lưu câu chữ) → đổi ngôn ngữ thì thông báo đang hiện đổi theo.
 * code/raw: lỗi từ server, dịch theo mã; mã lạ thì hiện nguyên câu server gửi.
 */
type Msg = { key?: string; params?: Record<string, string | number>; code?: string; raw?: string };
import { PeerLink, describeRoute, getSelectedRoute } from '../webrtc/webrtc';

/**
 * recovering (GĐ6): đã từng xem được, giờ video chập chờn/mất → đang tự hồi phục, KHÔNG bắt người xem F5.
 */
type Phase = 'no-code' | 'password' | 'joining' | 'waiting' | 'connecting' | 'watching' | 'recovering' | 'ended';

/** Video mất quá lâu (sharer ICE restart cũng không cứu được) → nối lại từ đầu. */
const RECOVER_TIMEOUT_MS = 15_000;
/** Số lần nối lại từ đầu liên tiếp mà không thành công → bỏ cuộc, hiện nút "Thử lại". */
const MAX_REJOINS = 3;
/** Server vừa restart: phòng chưa có lại cho tới khi sharer nối lại → thử join lại mỗi 3 s, tối đa ~1 phút. */
const ROOM_RETRY_MS = 3_000;
const MAX_ROOM_RETRIES = 20;
/** Mật khẩu (dùng chung với người share). localStorage: mở lại link hôm sau không phải gõ lại. */
const VIEW_PASSWORD_KEY = 'viewPassword';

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
  imports: [LivePlayer],
  templateUrl: './view.html',
  providers: [SignalingService],
})
export class View implements OnInit {
  /** Lấy từ URL /view/:code (withComponentInputBinding trong app.config). */
  readonly code = input<string>();

  protected readonly signaling = inject(SignalingService);
  protected readonly i = inject(I18n);
  protected readonly maxAttempts = MAX_RECONNECT_ATTEMPTS;
  private readonly router = inject(Router);

  protected readonly phase = signal<Phase>('joining');
  protected readonly remoteStream = signal<MediaStream | null>(null);
  protected readonly connectionState = signal<RTCPeerConnectionState | '-'>('-');
  protected readonly resolution = signal('');
  protected readonly message = signal<Msg | null>(null);
  protected readonly recoverMessage = signal<Msg | null>(null);
  /** Đường kết nối đang dùng: host / srflx / relay (GĐ3). */
  protected readonly route = signal('');
  protected readonly replaced = computed(() => this.signaling.closeCode() === CLOSE_REPLACED);
  protected readonly passwordError = signal<Msg | null>(null);

  private peer: PeerLink | null = null;
  private iceServers: RTCIceServer[] | undefined;
  private routeTimer: ReturnType<typeof setInterval> | undefined;
  private recoverTimer: ReturnType<typeof setTimeout> | undefined;
  private roomRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private rejoins = 0;
  private roomRetries = 0;
  private joinedOnce = false;

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m));
    // GĐ6: mỗi lần WebSocket nối được (lần đầu hoặc nối lại) → join lại phòng.
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(() => this.sendJoin());
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.roomRetryTimer);
      this.closePeer();
    });

    // Bị tab mới thay thế → phải tự đóng video ở tab này (DESIGN #13).
    // Lưu ý: KHÔNG đóng video khi WebSocket rớt vì lý do khác: server chết thì video P2P vẫn chạy (#18).
    effect(() => {
      if (this.replaced()) {
        untracked(() => {
          this.closePeer();
          this.end({ key: 'view.msgReplaced' });
        });
      }
    });

    // Bị người share mời ra, hoặc sai mật khẩu quá nhiều lần → dừng hẳn, không tự nối lại.
    effect(() => {
      const code = this.signaling.closeCode();
      if (code === CLOSE_KICKED || code === CLOSE_TOO_MANY_ATTEMPTS) {
        untracked(() => {
          this.closePeer();
          this.end({ key: code === CLOSE_KICKED ? 'view.msgKicked' : 'view.msgTooMany' });
        });
      }
    });
  }

  ngOnInit(): void {
    if (!this.code()) {
      this.phase.set('no-code');
      return;
    }
    this.signaling.start();
  }

  /**
   * connected = "video của tôi vẫn chạy tốt, tôi chỉ vừa nối lại WebSocket" → sharer giữ nguyên kết nối.
   * false → sharer tạo kết nối mới.
   */
  private sendJoin(): void {
    const code = this.code();
    if (!code || this.phase() === 'ended') return;
    const password = localStorage.getItem(VIEW_PASSWORD_KEY);
    this.signaling.send({
      type: 'join-room',
      code,
      viewerId: getViewerId(),
      connected: this.peer?.pc.connectionState === 'connected',
      // Đang xem trên điện thoại → người share sẽ thấy gợi ý chọn cấu hình nhẹ (1080p + H264)
      mobile: matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent),
      ...(password ? { password } : {}),
    });
  }

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'joined':
        this.joinedOnce = true;
        this.roomRetries = 0;
        this.iceServers = msg.iceServers;
        // Đang xem tốt (chỉ WebSocket vừa nối lại) → giữ nguyên video, xoá thông báo "đang hồi phục".
        // (Bug bắt được khi tự phá GĐ6: thiếu đoạn này thì UI kẹt ở "Đang chờ người chia sẻ…" dù video vẫn chạy.)
        if (this.peer?.pc.connectionState === 'connected') {
          this.clearRecovery();
          this.phase.set('watching');
          break;
        }
        // Sharer đang KHÔNG phát → không có gì để hồi phục, về "chờ".
        // (Bug thứ 2 bắt được khi tự phá: thiếu đoạn này thì viewer cứ "kết nối lại từ đầu" rồi báo lỗi.)
        if (msg.state === 'WAITING') {
          this.clearRecovery();
          this.phase.set('waiting');
          break;
        }
        // LIVE: chờ offer từ sharer. Đang hồi phục thì giữ thông báo hồi phục.
        if (this.phase() !== 'recovering') this.phase.set('connecting');
        break;
      case 'stream-started':
        if (this.phase() !== 'watching') this.phase.set('connecting');
        break;
      case 'offer':
        await this.acceptOffer(msg.data);
        break;
      case 'ice-candidate':
        // Candidate của kết nối cũ (gen khác) → bỏ qua.
        if (this.peer && msg.data.gen === this.peer.gen) {
          await this.peer.addIceCandidate(msg.data).catch((e) => console.warn('addIceCandidate', e));
        }
        break;
      case 'stream-stopped':
        this.clearRecovery();
        this.closePeer();
        this.phase.set('waiting');
        break;
      case 'room-closed':
        this.closePeer();
        this.end({ key: 'view.msgRoomClosed' });
        break;
      case 'error':
        // Phòng yêu cầu mật khẩu → hiện ô nhập. Sai thì xoá mật khẩu đã lưu.
        if (msg.code.startsWith('AUTH_')) {
          if (msg.code !== 'AUTH_REQUIRED') localStorage.removeItem(VIEW_PASSWORD_KEY);
          this.passwordError.set(msg.code === 'AUTH_REQUIRED' ? null : { code: msg.code, raw: msg.message });
          this.phase.set('password');
          return;
        }
        // Đã từng ở trong phòng mà giờ "không tìm thấy": thường là server vừa restart, phòng sẽ có lại
        // khi sharer nối lại (resume-room). Chờ và thử lại, không báo lỗi ngay.
        if (msg.code === 'ROOM_NOT_FOUND' && this.joinedOnce && this.roomRetries < MAX_ROOM_RETRIES) {
          this.roomRetries++;
          this.recover({ key: 'view.recoverWaitSharer' });
          clearTimeout(this.roomRetryTimer);
          this.roomRetryTimer = setTimeout(() => this.sendJoin(), ROOM_RETRY_MS);
          return;
        }
        this.closePeer();
        this.end({ code: msg.code, raw: msg.message });
        break;
    }
  }

  private async acceptOffer(offer: SignalDescription): Promise<void> {
    // ICE restart: CÙNG kết nối, chỉ đổi đường mạng → đàm phán lại trên peer hiện tại, giữ nguyên video.
    if (offer.iceRestart) {
      if (!this.peer || this.peer.gen !== offer.gen) return; // restart của kết nối đã bỏ
      await this.peer.setRemoteDescription(offer);
      await this.peer.pc.setLocalDescription();
      this.signaling.send({ type: 'answer', data: { ...this.peer.pc.localDescription!.toJSON(), gen: this.peer.gen } });
      return;
    }

    // Kết nối mới: đóng cái cũ trước, không bao giờ giữ 2 peer cùng lúc.
    this.closePeer();
    const peer = new PeerLink(this.iceServers, offer.gen);
    this.peer = peer;
    if (this.phase() !== 'recovering') this.phase.set('connecting');

    peer.pc.addEventListener('track', (e) => this.remoteStream.set(e.streams[0] ?? new MediaStream([e.track])));
    peer.pc.addEventListener('icecandidate', (e) => {
      // Viewer chỉ gửi cho sharer, nên không cần "to".
      if (e.candidate) this.signaling.send({ type: 'ice-candidate', data: { ...e.candidate.toJSON(), gen: peer.gen } });
    });
    peer.pc.addEventListener('connectionstatechange', () => this.onPeerState(peer));

    await peer.setRemoteDescription(offer);
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'answer', data: { ...peer.pc.localDescription!.toJSON(), gen: peer.gen } });
  }

  /**
   * State machine phía người xem (GĐ6):
   *   connected → watching
   *   disconnected / failed → recovering: GIỮ video đứng hình, chờ sharer ICE restart.
   *     15 s vẫn chưa được → nối lại từ đầu (đóng peer, nối lại WebSocket, join với connected=false).
   *     3 lần liền vẫn không được → bỏ cuộc, hiện nút "Thử lại" (retry có giới hạn).
   */
  private onPeerState(peer: PeerLink): void {
    if (this.peer !== peer) return; // sự kiện của kết nối cũ
    const state = peer.pc.connectionState;
    this.connectionState.set(state);

    if (state === 'connected') {
      this.clearRecovery();
      this.phase.set('watching');
      this.watchRoute(peer.pc);
    } else if (state === 'disconnected' || state === 'failed') {
      this.recover({ key: state === 'disconnected' ? 'view.recoverFlaky' : 'view.recoverLost' });
    }
  }

  private recover(message: Msg): void {
    this.recoverMessage.set(message);
    this.phase.set('recovering');
    if (this.recoverTimer) return; // đã đang đếm giờ
    this.recoverTimer = setTimeout(() => {
      this.recoverTimer = undefined;
      if (this.peer?.pc.connectionState === 'connected') return;
      this.rejoins++;
      if (this.rejoins > MAX_REJOINS) {
        this.closePeer();
        this.end({ key: 'view.msgGiveUp' });
        return;
      }
      this.recoverMessage.set({ key: 'view.recoverRejoin', params: { n: this.rejoins, max: MAX_REJOINS } });
      this.closePeer();
      this.signaling.reconnectNow(); // nối lại WebSocket → opened$ → join (connected=false) → sharer gửi offer mới
    }, RECOVER_TIMEOUT_MS);
  }

  /** Thoát trạng thái hồi phục: huỷ hẹn giờ, reset bộ đếm, xoá thông báo. */
  private clearRecovery(): void {
    clearTimeout(this.recoverTimer);
    this.recoverTimer = undefined;
    clearTimeout(this.roomRetryTimer);
    this.rejoins = 0;
    this.recoverMessage.set(null);
  }

  /** Đọc lại mỗi 5 giây: ICE có thể đổi đường giữa chừng, và RTT thay đổi. */
  private watchRoute(pc: RTCPeerConnection): void {
    clearInterval(this.routeTimer);
    const read = async () => this.route.set(describeRoute(await getSelectedRoute(pc), (k) => this.i.t(k)));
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

  /** Dịch một thông báo theo ngôn ngữ đang chọn (gọi trong template → tự cập nhật khi đổi ngôn ngữ). */
  protected msg(m: Msg | null): string {
    if (!m) return '';
    if (m.code) return this.i.error(m.code, m.raw ?? m.code);
    return m.key ? this.i.t(m.key, m.params) : (m.raw ?? '');
  }

  private end(message: Msg): void {
    clearTimeout(this.recoverTimer);
    this.recoverTimer = undefined;
    this.message.set(message);
    this.phase.set('ended');
  }

  /** Nút "Thử lại" sau khi bỏ cuộc. */
  protected retry(): void {
    this.rejoins = 0;
    this.roomRetries = 0;
    this.message.set(null);
    this.phase.set('joining');
    if (this.signaling.state() === 'open') this.signaling.reconnectNow();
    else this.signaling.retryNow();
  }

  protected submitPassword(password: string): void {
    if (!password) return;
    localStorage.setItem(VIEW_PASSWORD_KEY, password);
    this.passwordError.set(null);
    this.phase.set('joining');
    this.sendJoin();
  }

  protected goToRoom(code: string): void {
    const trimmed = code.trim().split('/').pop();
    if (trimmed) void this.router.navigate(['/view', trimmed]); // route khác → component mới → ngOnInit join
  }
}
