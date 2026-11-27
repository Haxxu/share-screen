import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { SrcObjectDirective } from '../webrtc/src-object.directive';
import {
  RTC_CONFIG,
  describeTrack,
  parseDescription,
  serializeDescription,
  stopStream,
  waitForIceGatheringComplete,
} from '../webrtc/webrtc';

type Step = 'idle' | 'preview' | 'gathering' | 'waiting-answer' | 'connected';

const MAX_VIDEO_BITRATE = 15_000_000; // 15 Mbps
const MAX_FRAMERATE = 60;

@Component({
  selector: 'app-share',
  imports: [SrcObjectDirective],
  templateUrl: './share.html',
})
export class Share {
  protected readonly step = signal<Step>('idle');
  protected readonly stream = signal<MediaStream | null>(null);
  protected readonly trackInfo = signal<string[]>([]);
  protected readonly offerText = signal('');
  protected readonly answerText = signal('');
  protected readonly connectionState = signal<RTCPeerConnectionState | '-'>('-');
  protected readonly error = signal('');
  protected readonly hasAudio = computed(() => (this.stream()?.getAudioTracks().length ?? 0) > 0);

  private pc: RTCPeerConnection | null = null;

  constructor() {
    // Rời trang (đổi route, đóng component) → phải dọn, nếu không Chrome vẫn giữ quyền share màn hình.
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** Bước 1: chọn màn hình/cửa sổ và xem preview TRƯỚC khi gửi cho ai (DESIGN #21). */
  protected async pickScreen(): Promise<void> {
    this.error.set('');
    try {
      const options = {
        video: { frameRate: { ideal: 60 } },
        // Spike âm thanh: xin âm thanh hệ thống. Chrome chỉ cho chọn khi share tab hoặc cả màn hình.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'include',
        selfBrowserSurface: 'exclude', // không cho share chính tab này (tránh hiệu ứng gương vô tận)
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
      } as DisplayMediaStreamOptions;

      const stream = await navigator.mediaDevices.getDisplayMedia(options);

      // Người dùng bấm "Dừng chia sẻ" trên thanh của Chrome → track 'ended' → dọn dẹp toàn bộ.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => this.stop());

      this.stream.set(stream);
      this.trackInfo.set(stream.getTracks().map(describeTrack));
      this.step.set('preview');
    } catch (e) {
      // NotAllowedError = người dùng bấm Huỷ trong hộp thoại chọn màn hình: không phải lỗi thật.
      if (e instanceof DOMException && e.name === 'NotAllowedError') return;
      this.error.set(String(e));
    }
  }

  /** Bước 2: tạo RTCPeerConnection, gắn track, tạo offer, đợi gom đủ ICE candidate. */
  protected async createOffer(): Promise<void> {
    const stream = this.stream();
    if (!stream || this.pc) return; // chống bấm 2 lần → 2 peer connection (DESIGN #14)
    this.error.set('');

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;
    pc.addEventListener('connectionstatechange', () => {
      this.connectionState.set(pc.connectionState);
      if (pc.connectionState === 'connected') this.step.set('connected');
    });

    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    this.step.set('gathering');
    await pc.setLocalDescription(); // tự tạo offer + đặt làm local description
    await waitForIceGatheringComplete(pc);
    if (this.pc !== pc) return; // đã bấm Dừng trong lúc đợi

    this.offerText.set(serializeDescription(pc.localDescription));
    this.step.set('waiting-answer');
  }

  /** Bước 3: dán answer từ tab View. */
  protected async applyAnswer(): Promise<void> {
    if (!this.pc) return;
    this.error.set('');
    try {
      const answer = parseDescription(this.answerText(), 'answer');
      await this.pc.setRemoteDescription(answer);
      await this.applyEncodingLimits(this.pc);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Nâng trần bitrate mặc định (~2.5 Mbps) của Chrome. Baseline GĐ1: 2K nhưng 0.02 bit/pixel → mờ.
   * ⚠️ Số đặt tay, chỉ đúng trên localhost. Qua internet phải ≤ 65% đoạn hẹp nhất (DESIGN §3).
   * GĐ4 sẽ chuyển thành cấu hình + đo bằng getStats().
   */
  private async applyEncodingLimits(pc: RTCPeerConnection): Promise<void> {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender) return;
    const params = sender.getParameters();
    if (!params.encodings?.length) return; // chưa negotiate xong thì encodings có thể rỗng
    params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
    params.encodings[0].maxFramerate = MAX_FRAMERATE;
    await sender.setParameters(params);
  }

  protected async copy(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
  }

  /** Dọn dẹp: dừng track (tắt quyền share) + đóng peer connection. Gọi nhiều lần vẫn an toàn. */
  protected stop(): void {
    stopStream(this.stream());
    this.pc?.close();
    this.pc = null;
    this.stream.set(null);
    this.trackInfo.set([]);
    this.offerText.set('');
    this.answerText.set('');
    this.connectionState.set('-');
    this.step.set('idle');
  }
}
