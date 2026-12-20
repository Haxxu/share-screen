import { Component, DestroyRef, HostListener, inject, output, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { describeRoute } from '../../webrtc/webrtc';
import { PeerDetail, PeerSample } from '../voice-peer';
import { VoiceService } from '../voice.service';

const POLL_MS = 1_000;

/**
 * V5: bảng số liệu từng thành viên (đường đi, RTT, jitter buffer, mất gói, concealment, kbps).
 * Vòng đo (1 s) chỉ chạy khi component này tồn tại: cha dùng @if nên đóng panel = huỷ component = onDestroy dừng timer.
 */
@Component({
  selector: 'app-peer-stats-panel',
  template: `
    <div class="head">
      <b>{{ i.t('pstats.title') }}</b>
      <button type="button" class="x" (click)="closed.emit()" [attr.aria-label]="i.t('settings.close')">✕</button>
    </div>
    @for (d of rows(); track d.user) {
      <div class="peer">
        <div class="who" [title]="d.user">{{ voice.nameOf(d.user) }} <span class="st" [class.bad]="d.state === 'failed' || d.state === 'disconnected'">{{ d.state }}</span></div>
        <div class="route">{{ route(d) || '–' }}</div>
        <div class="grid">
          <span>{{ i.t('stats.rtt') }}</span><b>{{ fmt(d.rttMs, ' ms') }}</b>
          <span>{{ i.t('pstats.jbuf') }}</span><b>{{ fmt(d.jitterBufferMs, ' ms') }}</b>
          <span>{{ i.t('stats.loss') }}</span><b>{{ fmt(d.lossPct, ' %') }}</b>
          <span>{{ i.t('pstats.conceal') }}</span><b>{{ fmt(d.concealPct, ' %') }}</b>
          <span>{{ i.t('pstats.in') }}</span><b>{{ fmt(d.inKbps, ' kbps') }}</b>
          <span>{{ i.t('pstats.out') }}</span><b>{{ fmt(d.outKbps, ' kbps') }}</b>
        </div>
      </div>
    } @empty {
      <div class="muted">{{ i.t('pstats.empty') }}</div>
    }
  `,
  styles: `
    :host { display: block; width: 320px; max-height: 60vh; overflow-y: auto; background: #111214; border-radius: 8px; padding: 10px 12px; box-shadow: 0 8px 16px rgba(0, 0, 0, 0.5); font-size: 12px; color: #dbdee1; }
    .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
    .x { background: transparent; color: #b5bac1; padding: 2px 6px; }
    .peer { border-top: 1px solid #2b2d31; padding: 6px 0; }
    .who { font-weight: 700; font-size: 13px; }
    .st { font-weight: 400; color: #23a559; margin-left: 6px; }
    .st.bad { color: #ed4245; }
    .route { color: #949ba4; margin: 2px 0 4px; word-break: break-word; }
    .grid { display: grid; grid-template-columns: 1fr auto 1fr auto 1fr auto; gap: 2px 8px; }
    .grid span { color: #949ba4; }
    .muted { color: #949ba4; }
    /* Điện thoại: bottom sheet (cha đặt position: fixed + left/right 0), cao tối đa 85vh, ✕ đủ to để chạm, lưới 2 cặp nhãn/giá trị cho vừa 375 px */
    @media (max-width: 700px) {
      :host { width: auto; max-height: 85vh; border-radius: 16px 16px 0 0; padding: 14px 16px calc(14px + env(safe-area-inset-bottom)); font-size: 13px; animation: sheet-up 0.18s ease-out; }
      .x { min-width: 44px; min-height: 44px; font-size: 18px; }
      .grid { grid-template-columns: 1fr auto 1fr auto; gap: 4px 10px; }
    }
    @keyframes sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
    @media (prefers-reduced-motion: reduce) { :host { animation: none !important; } }
  `,
})
export class PeerStatsPanel {
  protected readonly i = inject(I18n);
  protected readonly voice = inject(VoiceService);
  readonly closed = output<void>();
  protected readonly rows = signal<PeerDetail[]>([]);

  private readonly prev = new Map<string, PeerSample>();
  private busy = false;
  private readonly timer = setInterval(() => void this.poll(), POLL_MS);

  constructor() {
    void this.poll();
    inject(DestroyRef).onDestroy(() => clearInterval(this.timer));
  }

  @HostListener('document:keydown.escape')
  protected esc(): void {
    this.closed.emit();
  }

  private async poll(): Promise<void> {
    if (this.busy) return; // getStats chậm hơn 1 s thì bỏ nhịp, không chồng
    this.busy = true;
    try {
      this.rows.set(await this.voice.peerDetails(this.prev));
    } finally {
      this.busy = false;
    }
  }

  protected route(d: PeerDetail): string {
    // RTT đã có ô riêng nên bỏ khỏi chuỗi để khỏi lặp.
    return d.route ? describeRoute({ ...d.route, rttMs: null }, (k) => this.i.t(k)) : '';
  }

  protected fmt(v: number | null, unit: string): string {
    return v == null ? '–' : v + unit;
  }
}
