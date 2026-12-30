/**
 * Âm lượng riêng của MỘT người (0–400 %) và limiter chung. Tách riêng để đo được bằng OfflineAudioContext.
 *
 *  - 0–100 %: source → gain → đích. Không thêm gì (như trước).
 *  - Trên 100 %: source → gain → compressor → makeup → đích. Chỉ nhân gain thì giọng nhỏ vẫn nhỏ (và giọng to
 *    bị limiter đè); compressor kéo phần nhỏ lên gần phần to. Tham số đi liền mạch từ "trong suốt" (ratio 1,
 *    makeup 1) ở 100 % tới mạnh nhất ở 400 %, nên không có bước nhảy âm lượng khi vừa qua 100 %.
 */
const BOOST_THRESHOLD_DB = -30;
const BOOST_KNEE_DB = 10;
const BOOST_MAX_RATIO = 8;
const BOOST_MAX_MAKEUP = 1.8;

export function createLimiter(ctx: BaseAudioContext): DynamicsCompressorNode {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;
  return limiter;
}

export class VolumeChain {
  private readonly gain: GainNode;
  private boost: { comp: DynamicsCompressorNode; makeup: GainNode } | null = null;
  private boosted: boolean | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    source: AudioNode,
    private readonly out: AudioNode,
    volume: number,
  ) {
    this.gain = ctx.createGain();
    this.gain.gain.value = volume;
    source.connect(this.gain);
    this.route(volume);
  }

  set(volume: number): void {
    this.route(volume);
    this.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02);
  }

  disconnect(): void {
    this.gain.disconnect();
    this.boost?.comp.disconnect();
    this.boost?.makeup.disconnect();
  }

  private route(volume: number): void {
    const boosted = volume > 1;
    if (boosted !== this.boosted) {
      this.boosted = boosted;
      this.disconnect();
      if (boosted) {
        this.boost ??= this.createBoost();
        this.gain.connect(this.boost.comp);
        this.boost.comp.connect(this.boost.makeup);
        this.boost.makeup.connect(this.out);
      } else {
        this.gain.connect(this.out);
      }
    }
    if (boosted && this.boost) {
      const t = Math.min(1, (volume - 1) / 3);
      this.boost.comp.ratio.value = 1 + (BOOST_MAX_RATIO - 1) * t;
      this.boost.makeup.gain.value = 1 + (BOOST_MAX_MAKEUP - 1) * t;
    }
  }

  private createBoost(): { comp: DynamicsCompressorNode; makeup: GainNode } {
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = BOOST_THRESHOLD_DB;
    comp.knee.value = BOOST_KNEE_DB;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    return { comp, makeup: this.ctx.createGain() };
  }
}
