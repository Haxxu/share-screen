import { Component, DestroyRef, HostListener, inject, output, signal } from '@angular/core';
import { I18n } from '../../i18n/i18n.service';
import { Icon } from '../icon/icon';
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
  imports: [Icon],
  host: { class: 'block max-h-[60vh] w-80 animate-pop-in overflow-y-auto rounded-card bg-surface-950 px-3 py-2.5 text-xs text-text shadow-pop phone:max-h-[85dvh] phone:w-auto phone:animate-sheet-up phone:rounded-t-sheet phone:rounded-b-none phone:px-4 phone:pt-3.5 phone:pb-[calc(0.875rem+env(safe-area-inset-bottom))] phone:text-[13px] phone:shadow-sheet' },
  template: `
    <div class="mb-1.5 flex items-center justify-between">
      <b class="text-strong">{{ i.t('pstats.title') }}</b>
      <button type="button" class="icon-btn size-7 phone:size-11" (click)="closed.emit()" [attr.aria-label]="i.t('settings.close')"><app-icon name="x" [size]="16" /></button>
    </div>
    @for (d of rows(); track d.user) {
      <div class="border-t border-surface-800 py-1.5">
        <div class="text-[13px] font-bold text-strong" [title]="d.user">{{ voice.nameOf(d.user) }} <span class="ml-1.5 font-normal" [class]="d.state === 'failed' || d.state === 'disconnected' ? 'text-live' : 'text-success'">{{ d.state }}</span></div>
        <div class="mt-0.5 mb-1 break-words text-muted">{{ route(d) || '–' }}</div>
        <div class="grid grid-cols-[1fr_auto_1fr_auto_1fr_auto] gap-x-2 gap-y-0.5 phone:grid-cols-[1fr_auto_1fr_auto] phone:gap-x-2.5 phone:gap-y-1 [&>span]:text-muted">
          <span>{{ i.t('stats.rtt') }}</span><b>{{ fmt(d.rttMs, ' ms') }}</b>
          <span>{{ i.t('pstats.jbuf') }}</span><b>{{ fmt(d.jitterBufferMs, ' ms') }}</b>
          <span>{{ i.t('stats.loss') }}</span><b>{{ fmt(d.lossPct, ' %') }}</b>
          <span>{{ i.t('pstats.conceal') }}</span><b>{{ fmt(d.concealPct, ' %') }}</b>
          <span>{{ i.t('pstats.in') }}</span><b>{{ fmt(d.inKbps, ' kbps') }}</b>
          <span>{{ i.t('pstats.out') }}</span><b>{{ fmt(d.outKbps, ' kbps') }}</b>
        </div>
      </div>
    } @empty {
      <div class="text-muted">{{ i.t('pstats.empty') }}</div>
    }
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
