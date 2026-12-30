/**
 * MỘT máy trạng thái cho mọi lần (mở lại) mic: vào kênh, đổi thiết bị, hệ điều hành lấy mất mic (cuộc gọi),
 * track `ended`. Đảm bảo không bao giờ có hai getUserMedia chạy chồng nhau, thử lại có backoff, và dừng hẳn khi rời kênh.
 */
const BACKOFF_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
/** Mic vừa mở được đã hỏng ngay trong khoảng này → đừng mở lại liền tay (chống vòng lặp nóng). */
const FLAP_MS = 2_000;
/** Sống được chừng này thì lần hỏng sau tính lại backoff từ đầu. */
const STABLE_MS = 10_000;

export interface MicRecoveryHost {
  /** Mở mic. Trả false nếu mở được nhưng track đang bị hệ điều hành tắt tiếng (thử lại sau). Ném lỗi nếu không mở được. */
  attempt(): Promise<boolean>;
  /** Trả true nếu nên tự thử lại theo backoff. */
  failed(error: unknown): boolean;
}

export class MicRecovery {
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private lastOk = -Infinity;
  private cancelled = false;
  /** Người dùng từ chối quyền: KHÔNG tự xin lại (chỉ khi họ chủ động bấm). */
  private denied = false;

  constructor(private readonly host: MicRecoveryHost) {}

  /** Người dùng chủ động (vào kênh, đổi thiết bị, bấm bật mic): thử ngay, kể cả sau khi từng bị từ chối. */
  userRetry(): Promise<void> {
    this.denied = false;
    this.tries = 0;
    return this.run();
  }

  /** Tự động (track ended, trang hiện lại, cắm thiết bị). Đang chạy thì gộp thành một lần nữa sau đó. */
  retry(): void {
    if (this.denied || this.cancelled) return;
    this.newProblem();
    if (performance.now() - this.lastOk < FLAP_MS) this.later();
    else void this.run();
  }

  /** Hẹn thử lại sau (mặc định theo backoff). Đã hẹn rồi thì thôi. */
  later(delayMs?: number): void {
    if (this.denied || this.cancelled || this.timer !== undefined) return;
    if (delayMs !== undefined) this.newProblem();
    const delay = delayMs ?? BACKOFF_MS[Math.min(this.tries++, BACKOFF_MS.length - 1)];
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, delay);
  }

  /** Mic đã tự sống lại (unmute): bỏ lịch thử. */
  settled(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.tries = 0;
  }

  /** Rời kênh: huỷ mọi thứ, getUserMedia đang chạy (nếu có) trả về cũng bị bỏ. */
  cancel(): void {
    this.cancelled = true;
    this.settled();
  }

  /** Sự cố MỚI sau một quãng chạy ổn: tính backoff lại từ đầu (các lần thử lại của cùng sự cố thì không). */
  private newProblem(): void {
    if (performance.now() - this.lastOk > STABLE_MS) this.tries = 0;
  }

  private run(): Promise<void> {
    if (this.cancelled) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => (this.running = null));
    return this.running;
  }

  private async loop(): Promise<void> {
    do {
      this.again = false;
      clearTimeout(this.timer);
      this.timer = undefined;
      try {
        const healthy = await this.host.attempt();
        if (this.cancelled) return;
        this.lastOk = performance.now();
        if (!healthy) this.later();
      } catch (e) {
        if (this.cancelled) return;
        const name = e instanceof DOMException ? e.name : '';
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          this.denied = true;
          this.host.failed(e);
          return;
        }
        if (this.host.failed(e)) this.later();
      }
    } while (this.again && !this.cancelled);
  }
}
