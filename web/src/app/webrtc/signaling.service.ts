import { Injectable, OnDestroy, signal } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import type { VoiceServerMessage } from '../voice/voice-protocol';

/** Tin server gửi xuống (DESIGN §5). */
export type ServerMessage =
  | { type: 'room-created'; code: string; ownerToken: string; resumed: boolean; iceServers: RTCIceServer[] }
  | { type: 'joined'; state: 'WAITING' | 'LIVE'; iceServers: RTCIceServer[] }
  | { type: 'viewer-joined'; viewerId: string; connected?: boolean; mobile?: boolean }
  | { type: 'viewer-left'; viewerId: string }
  | { type: 'offer' | 'answer'; from: string; data: SignalDescription }
  | { type: 'ice-candidate'; from: string; data: SignalCandidate }
  | { type: 'stream-started' | 'stream-stopped' | 'room-closed' }
  | VoiceServerMessage
  | { type: 'pong' }
  | { type: 'error'; code: string; message: string };

/**
 * gen = "thế hệ" của RTCPeerConnection (GĐ6). Mỗi lần tạo kết nối mới thì gen tăng.
 * Answer/candidate mang gen cũ (của kết nối đã bỏ) sẽ bị bên nhận bỏ qua, không áp nhầm vào kết nối mới.
 * Server không đọc data, chỉ chuyển tiếp nguyên vẹn nên thêm field ở đây không cần sửa server.
 */
/** pc = tên kết nối (voice: 'voice'; Go Live sau này dùng giá trị khác). Room cũ không gửi field này. */
export type SignalDescription = RTCSessionDescriptionInit & { gen: number; iceRestart?: boolean; pc?: string };
export type SignalCandidate = RTCIceCandidateInit & { gen: number; pc?: string };

export type SocketState = 'connecting' | 'open' | 'reconnecting' | 'gave-up' | 'closed';

/** Mã đóng server dùng khi tab này bị tab mới (cùng người xem) thay thế. */
export const CLOSE_REPLACED = 4001;
/** Server ngắt vì sai mật khẩu quá nhiều lần. */
export const CLOSE_TOO_MANY_ATTEMPTS = 4003;
/** Người share đã mời người xem này ra khỏi phòng. */
export const CLOSE_KICKED = 4004;
/** Mã đóng tự dùng khi chủ động nối lại (heartbeat chết, reconnectNow). */
const CLOSE_RECONNECT = 4000;

/**
 * Gửi ping định kỳ để WebSocket không bị coi là "rảnh". Cloudflare Tunnel (và nhiều proxy) tự đóng
 * kết nối không có dữ liệu khoảng 100 giây. 25 giây là an toàn.
 */
const KEEPALIVE_MS = 25_000;
/** Quá lâu không nhận được pong → coi như kết nối đã chết dù trình duyệt chưa báo (heartbeat). */
const DEAD_AFTER_MS = KEEPALIVE_MS * 2 + 5_000;

/** Exponential backoff + full jitter (GĐ6). */
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 10_000;
export const MAX_RECONNECT_ATTEMPTS = 10;

/**
 * Một WebSocket tới signaling server, TỰ NỐI LẠI khi rớt (GĐ6).
 *
 * Mỗi lần nối được (lần đầu hoặc nối lại) → phát opened$. Component nghe opened$ để "xưng danh" lại
 * với server (sharer: resume-room, viewer: join-room), vì server không nhớ socket mới là ai.
 *
 * Provide ở cấp COMPONENT: rời trang → service bị huỷ → đóng socket, không nối lại nữa.
 */
@Injectable()
export class SignalingService implements OnDestroy {
  readonly state = signal<SocketState>('closed');
  readonly closeCode = signal<number | null>(null);
  /** Lần thử nối lại hiện tại (1..MAX), 0 khi đang ổn. */
  readonly attempt = signal(0);

  private socket: WebSocket | null = null;
  private keepalive: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private lastPong = 0;
  private stopped = false;
  private readonly incoming = new Subject<ServerMessage>();
  private readonly openedSubject = new Subject<{ reconnect: boolean }>();
  readonly messages$: Observable<ServerMessage> = this.incoming.asObservable();
  readonly opened$ = this.openedSubject.asObservable();
  private hasOpenedOnce = false;

  private readonly onOnline = () => {
    // Máy vừa có mạng lại → thử ngay, không đợi hết thời gian backoff.
    if (this.state() === 'reconnecting' || this.state() === 'gave-up') this.retryNow();
  };

  constructor() {
    window.addEventListener('online', this.onOnline);
  }

  /** Bắt đầu kết nối (chỉ gọi 1 lần). Từ đó service tự lo việc nối lại. */
  start(): void {
    this.stopped = false;
    this.open();
  }

  /** Nút "Thử lại" sau khi đã bỏ cuộc, hoặc khi vừa có mạng lại. */
  retryNow(): void {
    clearTimeout(this.retryTimer);
    this.attempt.set(0);
    this.open();
  }

  /** Chủ động bỏ kết nối hiện tại và nối lại ngay (viewer muốn join lại từ đầu). */
  reconnectNow(): void {
    this.socket?.close(CLOSE_RECONNECT, 'reconnect');
  }

  send(message: Record<string, unknown>): boolean {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return true;
    }
    return false; // đang mất kết nối: tin bị bỏ, sẽ đồng bộ lại sau khi nối lại (opened$)
  }

  private open(): void {
    if (this.stopped) return;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    if (this.attempt() === 0) this.state.set('connecting');

    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      const reconnect = this.hasOpenedOnce;
      this.hasOpenedOnce = true;
      this.state.set('open');
      this.attempt.set(0);
      this.closeCode.set(null);
      this.lastPong = Date.now();
      clearInterval(this.keepalive);
      this.keepalive = setInterval(() => this.heartbeat(socket), KEEPALIVE_MS);
      this.openedSubject.next({ reconnect });
    });

    socket.addEventListener('message', (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(e.data) as ServerMessage;
      } catch {
        console.warn('Tin không phải JSON', e.data);
        return;
      }
      if (msg.type === 'pong') {
        this.lastPong = Date.now();
        return;
      }
      this.incoming.next(msg);
    });

    socket.addEventListener('close', (e) => {
      if (this.socket !== socket) return; // socket cũ, đã thay bằng socket mới
      clearInterval(this.keepalive);
      this.closeCode.set(e.code);
      // Không nối lại khi: rời trang, bị tab mới thay thế, bị server ngắt vì sai mật khẩu, hoặc bị mời ra.
      // (4005 "idle timeout" = server dọn kết nối chết lặng → VẪN nối lại bình thường.)
      if (this.stopped || e.code === CLOSE_REPLACED || e.code === CLOSE_TOO_MANY_ATTEMPTS || e.code === CLOSE_KICKED) {
        this.state.set('closed');
        return;
      }
      this.scheduleReconnect(e.code === CLOSE_RECONNECT);
    });
  }

  /**
   * Retry CÓ GIỚI HẠN (mục "Review gì" GĐ6) + jitter.
   * Không jitter: server restart → mọi client nối lại CÙNG một nhịp 0.5 s, 1 s, 2 s… → dồn vào server
   * thành từng đợt ("thundering herd"). Full jitter: chờ ngẫu nhiên trong [0, trần] → rải đều ra.
   */
  private scheduleReconnect(immediate: boolean): void {
    const n = this.attempt() + 1;
    if (n > MAX_RECONNECT_ATTEMPTS) {
      this.state.set('gave-up');
      return;
    }
    this.attempt.set(n);
    this.state.set('reconnecting');
    const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (n - 1));
    const delay = immediate ? 0 : Math.random() * ceiling;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.open(), delay);
  }

  /**
   * Heartbeat: gửi ping, và nếu quá lâu không có pong thì tự đóng để nối lại.
   * Vì sao cần: đổi mạng (Wi-Fi → 4G) có thể làm kết nối TCP "chết lặng", trình duyệt chưa báo close
   * trong nhiều phút. Không có heartbeat thì app cứ tưởng vẫn đang kết nối.
   */
  private heartbeat(socket: WebSocket): void {
    if (Date.now() - this.lastPong > DEAD_AFTER_MS) {
      socket.close(CLOSE_RECONNECT, 'heartbeat timeout');
      return;
    }
    this.send({ type: 'ping' });
  }

  ngOnDestroy(): void {
    this.stopped = true;
    window.removeEventListener('online', this.onOnline);
    clearInterval(this.keepalive);
    clearTimeout(this.retryTimer);
    this.socket?.close(1000, 'page left');
    this.socket = null;
    this.incoming.complete();
    this.openedSubject.complete();
  }
}
