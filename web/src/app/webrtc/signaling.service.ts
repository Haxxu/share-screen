import { Injectable, OnDestroy, signal } from '@angular/core';
import { Observable, Subject } from 'rxjs';

/** Tin server gửi xuống (DESIGN §5). */
export type ServerMessage =
  | { type: 'room-created'; code: string }
  | { type: 'joined'; state: 'WAITING' | 'LIVE' }
  | { type: 'viewer-joined' | 'viewer-left'; viewerId: string }
  | { type: 'offer' | 'answer'; from: string; data: RTCSessionDescriptionInit }
  | { type: 'ice-candidate'; from: string; data: RTCIceCandidateInit }
  | { type: 'stream-started' | 'stream-stopped' | 'room-closed' }
  | { type: 'error'; code: string; message: string };

export type SocketState = 'connecting' | 'open' | 'closed';

/** Mã đóng server dùng khi tab này bị tab mới (cùng người xem) thay thế. */
export const CLOSE_REPLACED = 4001;

/**
 * Một WebSocket tới signaling server.
 *
 * Provide ở cấp COMPONENT (không phải root): rời trang → component bị huỷ → service bị huỷ
 * → ngOnDestroy đóng socket → server dọn phòng (DESIGN #20).
 */
@Injectable()
export class SignalingService implements OnDestroy {
  readonly state = signal<SocketState>('closed');
  readonly closeCode = signal<number | null>(null);

  private socket: WebSocket | null = null;
  private readonly incoming = new Subject<ServerMessage>();
  readonly messages$: Observable<ServerMessage> = this.incoming.asObservable();

  /** Cùng origin với trang: ws://localhost:4200/ws (qua proxy) hoặc wss://… khi qua tunnel HTTPS. */
  connect(): Promise<void> {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    this.state.set('connecting');
    this.closeCode.set(null);

    socket.addEventListener('message', (e) => {
      try {
        this.incoming.next(JSON.parse(e.data) as ServerMessage);
      } catch {
        console.warn('Tin không phải JSON', e.data);
      }
    });
    socket.addEventListener('close', (e) => {
      if (this.socket !== socket) return;
      this.state.set('closed');
      this.closeCode.set(e.code);
    });

    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => {
        this.state.set('open');
        resolve();
      }, { once: true });
      socket.addEventListener('error', () => reject(new Error('Không kết nối được signaling server')), { once: true });
    });
  }

  send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  ngOnDestroy(): void {
    this.socket?.close(1000, 'page left');
    this.socket = null;
    this.incoming.complete();
  }
}
