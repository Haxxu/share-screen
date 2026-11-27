import { Component, DestroyRef, inject, signal } from '@angular/core';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import { RTC_CONFIG, parseDescription, serializeDescription, waitForIceGatheringComplete } from '../webrtc/webrtc';

type Step = 'idle' | 'gathering' | 'answer-ready' | 'connected';

@Component({
  selector: 'app-view',
  imports: [SrcObjectDirective],
  templateUrl: './view.html',
})
export class View {
  protected readonly step = signal<Step>('idle');
  protected readonly offerText = signal('');
  protected readonly answerText = signal('');
  protected readonly remoteStream = signal<MediaStream | null>(null);
  protected readonly connectionState = signal<RTCPeerConnectionState | '-'>('-');
  protected readonly resolution = signal('');
  protected readonly muted = signal(true);
  protected readonly error = signal('');

  private pc: RTCPeerConnection | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  /** Dán offer → tạo answer → đợi gom đủ ICE → hiện answer để copy ngược lại tab Share. */
  protected async createAnswer(): Promise<void> {
    if (this.pc) return;
    this.error.set('');

    let offer: RTCSessionDescriptionInit;
    try {
      offer = parseDescription(this.offerText(), 'offer');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      return;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;

    // Track từ phía Share tới đây. e.streams[0] gom video + audio vào một MediaStream.
    pc.addEventListener('track', (e) => this.remoteStream.set(e.streams[0] ?? new MediaStream([e.track])));

    pc.addEventListener('connectionstatechange', () => {
      this.connectionState.set(pc.connectionState);
      if (pc.connectionState === 'connected') this.step.set('connected');
      // Bên Share bấm Dừng / đóng tab → kết nối 'failed' hoặc 'closed' (sau vài giây) → dọn.
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.error.set('Mất kết nối với người chia sẻ.');
        this.reset(false);
      }
    });

    try {
      this.step.set('gathering');
      await pc.setRemoteDescription(offer);
      await pc.setLocalDescription(); // tự tạo answer
      await waitForIceGatheringComplete(pc);
      if (this.pc !== pc) return;
      this.answerText.set(serializeDescription(pc.localDescription));
      this.step.set('answer-ready');
    } catch (e) {
      this.error.set(String(e));
      this.reset(false);
    }
  }

  protected onVideoResize(video: HTMLVideoElement): void {
    this.resolution.set(`${video.videoWidth}×${video.videoHeight}`);
  }

  protected async copy(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
  }

  /** Đóng kết nối. Giữ lại thông báo lỗi nếu clearError = false. */
  protected reset(clearError = true): void {
    this.pc?.close();
    this.pc = null;
    this.remoteStream.set(null);
    this.answerText.set('');
    this.resolution.set('');
    this.connectionState.set('-');
    this.step.set('idle');
    if (clearError) {
      this.error.set('');
      this.offerText.set('');
    }
  }
}
