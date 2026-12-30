import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ContentMode } from '../../webrtc/capture';
import { SendLimits } from './view-limits';

/**
 * Cầu nối tới phần quay màn hình native của app Android (docs/ANDROID.md, hợp đồng AndroidScreen).
 * App gắn `window.AndroidScreen` (WebMessageListener) cho đúng origin của server; trình duyệt thường không có.
 * Tin là chuỗi JSON; tin theo peer mang `id` = "<người xem>:<gen>" do trang đặt.
 */
declare global {
  interface Window {
    AndroidScreen?: {
      postMessage(message: string): void;
      addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
    };
  }
}

export interface CaptureSettings {
  shortSide: number;
  fps: number;
  mode: ContentMode;
}

export type NativeCommand =
  | { type: 'hello' }
  | ({ type: 'capture-start' | 'capture-quality' } & CaptureSettings)
  | { type: 'capture-stop' }
  | { type: 'peer-open'; id: string; iceServers: RTCIceServer[]; codec: string; limits: SendLimits }
  | { type: 'peer-offer'; id: string; iceRestart: boolean }
  | { type: 'peer-answer'; id: string; sdp: string }
  | { type: 'peer-candidate'; id: string; candidate: RTCIceCandidateInit }
  | { type: 'peer-limits'; id: string; limits: SendLimits }
  | { type: 'peer-stats' | 'peer-close'; id: string };

export interface NativeStats {
  type: 'peer-stats';
  id: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  bytesSent: number | null;
  codec: string | null;
  encoder: string | null;
  rttMs: number | null;
  limitation: string | null;
}

export type NativeEvent =
  | { type: 'hello'; v: number; video: boolean; audio: boolean }
  | { type: 'capture-started'; width: number; height: number; fps: number }
  | { type: 'capture-stopped'; reason: 'user' | 'system' | 'denied' | 'error' }
  | { type: 'capture-size'; width: number; height: number }
  | { type: 'peer-candidate'; id: string; candidate: RTCIceCandidateInit }
  | { type: 'peer-offer'; id: string; sdp: string }
  | { type: 'peer-state'; id: string; connection: RTCPeerConnectionState; signaling: RTCSignalingState }
  | { type: 'peer-error'; id: string; op: string }
  | NativeStats;

/**
 * Chỉ lo vận chuyển. providedIn root: MỘT lần cho mỗi lần tải trang, nên "hello → capture-stop" bên dưới đúng
 * nghĩa "tải lại trang thì dừng quay". App cũ không có object / không trả hello → available mãi false, tính năng ẩn.
 */
@Injectable({ providedIn: 'root' })
export class AndroidScreen {
  /** Đã nhận hello và app quay được hình. */
  readonly available = signal(false);
  private readonly incoming = new Subject<NativeEvent>();
  readonly events$ = this.incoming.asObservable();
  private readonly bridge = window.AndroidScreen;

  constructor() {
    if (!this.bridge) return;
    this.bridge.addEventListener('message', (e) => this.onMessage(e.data));
    this.send({ type: 'hello' });
  }

  send(command: NativeCommand): void {
    this.bridge?.postMessage(JSON.stringify(command));
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: NativeEvent;
    try {
      msg = JSON.parse(data) as NativeEvent;
    } catch {
      return;
    }
    if (typeof msg?.type !== 'string') return;
    if (msg.type === 'hello') {
      if (msg.v >= 1 && msg.video) {
        this.send({ type: 'capture-stop' }); // trang mới: dọn mọi thứ trang cũ để lại
        this.available.set(true);
      }
      return;
    }
    this.incoming.next(msg);
  }
}
