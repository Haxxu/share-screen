import { Component, DestroyRef, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { stopStream } from '../../webrtc/webrtc';
import { Icon } from '../icon/icon';
import { LogoutService } from '../logout.service';
import { AudioSettingsService } from '../audio-settings.service';
import { AndroidAudio } from '../route/android-audio.service';
import { RouteList } from '../route/route-list';

type Tab = 'voice' | 'account';

/** Chỉ Chrome/Edge có setSinkId trên HTMLMediaElement; Firefox/Safari thì chọn loa phải làm ở hệ điều hành. */
const SINK_SUPPORTED = 'setSinkId' in HTMLMediaElement.prototype;

/** Modal đơn giản: Esc hoặc bấm nền tối để đóng (chưa cần focus trap). */
@Component({
  selector: 'app-settings-dialog',
  imports: [Icon, RouteList],
  host: { class: 'font-sans' },
  template: `
    <div class="fixed inset-0 z-100 flex animate-fade-in items-center justify-center bg-black/70 phone:items-end" (click)="close()">
      <div class="relative flex h-[min(520px,90vh)] w-[min(720px,94vw)] animate-pop-in overflow-hidden rounded-card bg-surface-700 text-text shadow-dialog phone:h-auto phone:max-h-[85dvh] phone:w-full phone:animate-sheet-up phone:flex-col phone:rounded-t-sheet phone:rounded-b-none phone:shadow-sheet" role="dialog" aria-modal="true" [attr.aria-label]="i.t('settings.title')" (click)="$event.stopPropagation()">
        <aside class="flex w-50 flex-none flex-col gap-0.5 bg-surface-800 px-2 py-4 phone:w-auto phone:flex-row phone:items-center phone:gap-1 phone:overflow-x-auto phone:p-2 phone:pr-14">
          <h2 class="caps m-0 px-2 pb-2 phone:hidden">{{ i.t('settings.title') }}</h2>
          <button class="btn btn-ghost justify-start text-left phone:whitespace-nowrap" [class]="tab() === 'voice' ? 'bg-surface-500! text-strong!' : ''" (click)="tab.set('voice')">{{ i.t('settings.tab.voice') }}</button>
          <button class="btn btn-ghost justify-start text-left phone:whitespace-nowrap" [class]="tab() === 'account' ? 'bg-surface-500! text-strong!' : ''" (click)="tab.set('account')">{{ i.t('settings.tab.account') }}</button>
        </aside>
        <button class="icon-btn absolute top-2 right-2 z-10 phone:top-1 phone:right-1" (click)="close()" [attr.aria-label]="i.t('settings.close')"><app-icon name="x" [size]="20" /></button>
        <div class="flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto p-6 pt-10 phone:p-4 phone:pb-[calc(1rem+env(safe-area-inset-bottom))]">
          @if (tab() === 'voice') {
            @if (!hasLabels()) {
              <p class="m-0 text-[13px] text-muted">{{ i.t('settings.noLabels') }}</p>
              <button class="btn" (click)="allowMic()">{{ i.t('settings.allowMic') }}</button>
            }
            @if (app.state()) {
              <!-- App Android: chọn đường âm thanh thay cho hai ô thiết bị của trình duyệt. -->
              <h3 class="caps m-0 text-soft">{{ i.t('route.title') }}</h3>
              <app-route-list />
            } @else {
              <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.input') }}
                <select class="field" (change)="setInput($any($event.target).value)">
                  <option value="" [selected]="!inputSelected()">{{ i.t('settings.default') }}</option>
                  @for (d of inputs(); track d.deviceId) {
                    <option [value]="d.deviceId" [selected]="d.deviceId === s().inputDeviceId">{{ d.label || d.deviceId.slice(0, 8) }}</option>
                  }
                </select>
              </label>
              <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.output') }}
                <select class="field" [disabled]="!sinkOk" (change)="cfg.update({ outputDeviceId: $any($event.target).value })">
                  <option value="" [selected]="!outputSelected()">{{ i.t('settings.default') }}</option>
                  @for (d of outputs(); track d.deviceId) {
                    <option [value]="d.deviceId" [selected]="d.deviceId === s().outputDeviceId">{{ d.label || d.deviceId.slice(0, 8) }}</option>
                  }
                </select>
              </label>
              @if (!sinkOk) {
                <p class="m-0 text-[13px] text-muted">{{ i.t('settings.sinkUnsupported') }}</p>
              }
            }
            <div class="flex w-full items-center gap-3">
              <button class="btn" (click)="testing() ? stopTest() : startTest()">{{ i.t(testing() ? 'settings.testStop' : 'settings.testStart') }}</button>
              <div class="relative h-2.5 flex-1 overflow-hidden rounded-full bg-surface-950">
                <div class="h-full bg-success transition-[width] duration-75 ease-linear" [style.width.%]="level()"></div>
                @if (!s().pushToTalk && !s().autoSensitivity) {
                  <div class="absolute top-0 bottom-0 w-0.5 bg-warn" [style.left.%]="thresholdPct()"></div>
                }
              </div>
            </div>
            <p class="m-0 text-[13px] text-muted">{{ i.t('settings.testHint') }}</p>
            @if (testError()) {
              <p class="m-0 text-[13px] text-danger-fg" role="alert">{{ testError() }}</p>
            }

            <h3 class="caps mt-2 mb-0 text-soft">{{ i.t('settings.inputMode') }}</h3>
            <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().pushToTalk" (change)="cfg.update({ pushToTalk: !s().pushToTalk })" /> {{ i.t('settings.ptt') }}</label>
            @if (s().pushToTalk && touch) {
              <p class="m-0 text-[13px] text-muted">{{ i.t('settings.pttTouchNote') }}</p>
              <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.pttRelease') }}: {{ s().pttReleaseMs }} ms
                <input type="range" class="slider" min="0" max="2000" step="10" [value]="s().pttReleaseMs" (input)="cfg.update({ pttReleaseMs: +$any($event.target).value })" />
              </label>
            } @else if (s().pushToTalk) {
              <div class="flex w-full items-center gap-3">
                <button class="btn" (click)="recording() ? cancelRecord() : startRecord()">{{ recording() ? i.t('settings.pttPress') : i.t('settings.pttRecord') }}</button>
                <span class="rounded-md bg-surface-950 px-3 py-1.5 font-mono text-sm text-strong">{{ keyLabel(s().pttKey) }}</span>
              </div>
              <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.pttRelease') }}: {{ s().pttReleaseMs }} ms
                <input type="range" class="slider" min="0" max="2000" step="10" [value]="s().pttReleaseMs" (input)="cfg.update({ pttReleaseMs: +$any($event.target).value })" />
              </label>
              <p class="m-0 text-[13px] text-muted">{{ i.t('settings.pttFocusNote') }}</p>
            } @else {
              <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().autoSensitivity" (change)="cfg.update({ autoSensitivity: !s().autoSensitivity })" /> {{ i.t('settings.autoSens') }}</label>
              <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.sensitivity') }}: {{ s().sensitivityDb }} dBFS
                <input type="range" class="slider disabled:opacity-50" min="-60" max="0" step="1" [value]="s().sensitivityDb" [disabled]="s().autoSensitivity" (input)="cfg.update({ sensitivityDb: +$any($event.target).value })" />
              </label>
              <p class="m-0 text-[13px] text-muted">{{ i.t('settings.sensHint') }}</p>
            }

            <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().joinSounds" (change)="cfg.update({ joinSounds: !s().joinSounds })" /> {{ i.t('settings.joinSounds') }}</label>
            <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().aec" (change)="toggle('aec')" /> {{ i.t('settings.aec') }}</label>
            @if (!s().aec) {
              <p class="m-0 rounded-md border border-warn/60 bg-warn-bg px-3 py-2 text-[13px] text-warn">{{ i.t('settings.aecWarn') }}</p>
            }
            <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().ns" (change)="toggle('ns')" /> {{ i.t('settings.ns') }}</label>
            <label class="flex w-full cursor-pointer items-center gap-2 text-sm text-text phone:min-h-11"><input type="checkbox" class="size-4 accent-brand phone:size-5" [checked]="s().agc" (change)="toggle('agc')" /> {{ i.t('settings.agc') }}</label>
          } @else {
            <p class="m-0">{{ i.t('settings.username') }}: <b class="text-strong">{{ auth.user() }}</b></p>
            <label class="caps flex w-full flex-col gap-1.5">{{ i.t('settings.displayName') }}
              <input class="field" type="text" maxlength="32" [value]="nameDraft()" [placeholder]="auth.user() ?? ''" (input)="nameDraft.set($any($event.target).value); nameMsg.set('')" (keydown.enter)="saveName()" />
            </label>
            <div class="flex w-full items-center gap-3">
              <button class="btn" [disabled]="nameBusy() || nameDraft().trim() === (auth.displayName() ?? '')" (click)="saveName()">{{ i.t('settings.displayNameSave') }}</button>
              <span class="text-[13px] text-muted">{{ nameDraft().length }}/32</span>
            </div>
            <p class="m-0 text-[13px] text-muted">{{ i.t('settings.displayNameHint') }}</p>
            @if (nameMsg()) {
              <p class="m-0 text-[13px]" [class]="nameErr() ? 'text-danger-fg' : 'text-success'">{{ nameMsg() }}</p>
            }
            <button class="btn btn-danger" (click)="logout()">{{ i.t('settings.logout') }}</button>
          }
        </div>
      </div>
    </div>
  `,
})
export class SettingsDialog implements OnInit {
  protected readonly i = inject(I18n);
  protected readonly cfg = inject(AudioSettingsService);
  protected readonly app = inject(AndroidAudio);
  protected readonly auth = inject(AuthService);
  private readonly session = inject(LogoutService);

  readonly closed = output<void>();
  /** Mở thẳng tab nào (menu tài khoản → 'account'). Input chỉ có giá trị từ ngOnInit, không phải constructor. */
  readonly initialTab = input<Tab>('voice');

  ngOnInit(): void {
    this.tab.set(this.initialTab());
  }

  protected readonly s = this.cfg.settings;
  protected readonly tab = signal<Tab>('voice');
  protected readonly sinkOk = SINK_SUPPORTED;
  /** Màn cảm ứng: không có phím để gán, PTT là nút giữ trên màn hình. */
  protected readonly touch = matchMedia('(pointer: coarse)').matches;
  private destroyed = false;
  private testRun = 0;
  protected readonly inputs = signal<MediaDeviceInfo[]>([]);
  protected readonly outputs = signal<MediaDeviceInfo[]>([]);
  /** Chưa cấp quyền mic thì label rỗng (chống fingerprint): cần getUserMedia một lần mới có tên. */
  protected readonly hasLabels = computed(() => this.inputs().some((d) => d.label) || this.outputs().some((d) => d.label));  /** Thiết bị đã lưu nhưng không còn cắm → hiện "Mặc định" thay vì một ô chọn trống. */
  protected readonly inputSelected = computed(() => this.inputs().some((d) => d.deviceId === this.s().inputDeviceId));
  protected readonly outputSelected = computed(() => this.outputs().some((d) => d.deviceId === this.s().outputDeviceId));

  protected readonly testing = signal(false);
  protected readonly level = signal(0);
  protected readonly testError = signal('');
  protected readonly recording = signal(false);
  protected readonly nameDraft = signal(this.auth.displayName() ?? '');
  protected readonly nameBusy = signal(false);
  protected readonly nameMsg = signal('');
  protected readonly nameErr = signal(false);

  protected async saveName(): Promise<void> {
    const name = this.nameDraft().trim();
    if (this.nameBusy() || name === (this.auth.displayName() ?? '')) return;
    this.nameBusy.set(true);
    const err = await this.auth.setDisplayName(name);
    this.nameBusy.set(false);
    this.nameErr.set(err != null);
    this.nameMsg.set(err ? this.i.t('settings.displayNameErr.' + err) : this.i.t('settings.displayNameSaved'));
    if (!err) this.nameDraft.set(name);
  }
  /** Vạch ngưỡng thủ công trên thanh đo: cùng thang -60..0 dBFS với level(). */
  protected readonly thresholdPct = computed(() => ((this.s().sensitivityDb + 60) / 60) * 100);
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  private readonly onDeviceChange = () => void this.refreshDevices();

  constructor() {
    void this.refreshDevices();
    navigator.mediaDevices.addEventListener('devicechange', this.onDeviceChange);
    // Đóng dialog (kể cả bị huỷ khi rời trang) → luôn tắt mic, không để đèn mic sáng.
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      navigator.mediaDevices.removeEventListener('devicechange', this.onDeviceChange);
      this.cancelRecord();
      this.stopTest();
    });
  }

  @HostListener('document:keydown.escape')
  protected close(): void {
    this.closed.emit();
  }

  /** "Record keybind": phím kế tiếp thành phím PTT (Esc = huỷ). Lưu KeyboardEvent.code: không đổi theo bố cục bàn phím. */
  protected startRecord(): void {
    this.cancelRecord();
    this.recording.set(true);
    this.cfg.recordingKey.set(true); // bộ lắng nghe PTT bỏ qua phím này
    // Pha capture + stopImmediatePropagation: Esc huỷ việc gán chứ không đóng cả dialog.
    this.keyHandler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code !== 'Escape') this.cfg.update({ pttKey: e.code });
      this.cancelRecord();
    };
    document.addEventListener('keydown', this.keyHandler, true);
  }

  protected cancelRecord(): void {
    if (this.keyHandler) document.removeEventListener('keydown', this.keyHandler, true);
    this.keyHandler = null;
    this.recording.set(false);
    // Hoãn một nhịp: keyup của chính phím vừa gán không được tính là PTT.
    setTimeout(() => this.cfg.recordingKey.set(false));
  }

  protected keyLabel(code: string): string {
    if (code === 'Backquote') return '` (Backquote)';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    return code;
  }

  private async refreshDevices(): Promise<void> {
    // Chưa cấp quyền mic: Chrome trả về một mục giả có deviceId rỗng → bỏ đi, nếu không nó trùng với
    // tuỳ chọn "Mặc định" (value "") và ô chọn hiện trống.
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.deviceId !== '');
    this.inputs.set(all.filter((d) => d.kind === 'audioinput'));
    this.outputs.set(all.filter((d) => d.kind === 'audiooutput'));
  }

  protected async allowMic(): Promise<void> {
    this.testError.set('');
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      stopStream(tmp); // chỉ để được cấp quyền, không giữ mic
    } catch (e) {
      this.testError.set(this.i.t('settings.micError', { error: String(e) }));
    }
    await this.refreshDevices();
  }

  protected setInput(deviceId: string): void {
    this.cfg.update({ inputDeviceId: deviceId });
    this.restartTest();
  }

  protected toggle(key: 'aec' | 'ns' | 'agc'): void {
    this.cfg.update({ [key]: !this.s()[key] });
    this.restartTest();
  }

  private restartTest(): void {
    if (this.testing()) void this.startTest();
  }

  protected async startTest(): Promise<void> {
    this.stopTest();
    this.testError.set('');
    const run = this.testRun;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: this.cfg.micConstraints() });
      // Đóng dialog / bấm lại trong lúc chờ quyền: tắt ngay, không để mic mở mồ côi.
      if (this.destroyed || run !== this.testRun) return stopStream(stream);
      this.stream = stream;
    } catch (e) {
      this.testError.set(this.i.t('settings.micError', { error: String(e) }));
      return;
    }
    this.testing.set(true);
    await this.refreshDevices(); // có quyền rồi → có tên thiết bị
    // Nối vào AnalyserNode nhưng KHÔNG nối ra loa: chỉ đo, không nghe lại (tránh hú).
    this.ctx = new AudioContext();
    void this.ctx.resume(); // điện thoại: context tạo sau một await có thể ở trạng thái suspended
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    this.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-5);
      this.level.set(Math.max(0, Math.min(100, ((db + 60) / 60) * 100))); // -60 dBFS..0 → 0..100%
    }, 50);
  }

  protected stopTest(): void {
    this.testRun++;
    clearInterval(this.timer);
    stopStream(this.stream);
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
    this.testing.set(false);
    this.level.set(0);
  }

  protected async logout(): Promise<void> {
    this.closed.emit();
    await this.session.logoutEverywhere(); // cùng đường với menu tài khoản: rời voice → logout → /login
  }
}
