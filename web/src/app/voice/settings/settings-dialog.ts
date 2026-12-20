import { Component, DestroyRef, HostListener, computed, inject, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { I18n } from '../../i18n/i18n.service';
import { stopStream } from '../../webrtc/webrtc';
import { AudioSettingsService } from '../audio-settings.service';

type Tab = 'voice' | 'account';

/** Chỉ Chrome/Edge có setSinkId trên HTMLMediaElement; Firefox/Safari thì chọn loa phải làm ở hệ điều hành. */
const SINK_SUPPORTED = 'setSinkId' in HTMLMediaElement.prototype;

/** Modal đơn giản: Esc hoặc bấm nền tối để đóng (chưa cần focus trap). */
@Component({
  selector: 'app-settings-dialog',
  template: `
    <div class="overlay" (click)="close()">
      <div class="dlg" role="dialog" aria-modal="true" [attr.aria-label]="i.t('settings.title')" (click)="$event.stopPropagation()">
        <aside>
          <h2>{{ i.t('settings.title') }}</h2>
          <button [class.on]="tab() === 'voice'" (click)="tab.set('voice')">{{ i.t('settings.tab.voice') }}</button>
          <button [class.on]="tab() === 'account'" (click)="tab.set('account')">{{ i.t('settings.tab.account') }}</button>
        </aside>
        <div class="content">
          <button class="x" (click)="close()" [attr.aria-label]="i.t('settings.close')">✕</button>
          @if (tab() === 'voice') {
            @if (!hasLabels()) {
              <p class="muted small">{{ i.t('settings.noLabels') }}</p>
              <button class="pri" (click)="allowMic()">{{ i.t('settings.allowMic') }}</button>
            }
            <label>{{ i.t('settings.input') }}
              <select (change)="setInput($any($event.target).value)">
                <option value="" [selected]="!inputSelected()">{{ i.t('settings.default') }}</option>
                @for (d of inputs(); track d.deviceId) {
                  <option [value]="d.deviceId" [selected]="d.deviceId === s().inputDeviceId">{{ d.label || d.deviceId.slice(0, 8) }}</option>
                }
              </select>
            </label>
            <label>{{ i.t('settings.output') }}
              <select [disabled]="!sinkOk" (change)="cfg.update({ outputDeviceId: $any($event.target).value })">
                <option value="" [selected]="!outputSelected()">{{ i.t('settings.default') }}</option>
                @for (d of outputs(); track d.deviceId) {
                  <option [value]="d.deviceId" [selected]="d.deviceId === s().outputDeviceId">{{ d.label || d.deviceId.slice(0, 8) }}</option>
                }
              </select>
            </label>
            @if (!sinkOk) {
              <p class="muted small">{{ i.t('settings.sinkUnsupported') }}</p>
            }
            <div class="row">
              <button class="pri" (click)="testing() ? stopTest() : startTest()">{{ i.t(testing() ? 'settings.testStop' : 'settings.testStart') }}</button>
              <div class="meter">
                <div class="bar" [style.width.%]="level()"></div>
                @if (!s().pushToTalk && !s().autoSensitivity) {
                  <div class="thr" [style.left.%]="thresholdPct()"></div>
                }
              </div>
            </div>
            <p class="muted small">{{ i.t('settings.testHint') }}</p>
            @if (testError()) {
              <p class="error small">{{ testError() }}</p>
            }

            <h3>{{ i.t('settings.inputMode') }}</h3>
            <label class="sw"><input type="checkbox" [checked]="s().pushToTalk" (change)="cfg.update({ pushToTalk: !s().pushToTalk })" /> {{ i.t('settings.ptt') }}</label>
            @if (s().pushToTalk) {
              <div class="row">
                <button class="pri" (click)="recording() ? cancelRecord() : startRecord()">{{ recording() ? i.t('settings.pttPress') : i.t('settings.pttRecord') }}</button>
                <span class="key">{{ keyLabel(s().pttKey) }}</span>
              </div>
              <label>{{ i.t('settings.pttRelease') }}: {{ s().pttReleaseMs }} ms
                <input type="range" min="0" max="2000" step="10" [value]="s().pttReleaseMs" (input)="cfg.update({ pttReleaseMs: +$any($event.target).value })" />
              </label>
              <p class="muted small">{{ i.t('settings.pttFocusNote') }}</p>
            } @else {
              <label class="sw"><input type="checkbox" [checked]="s().autoSensitivity" (change)="cfg.update({ autoSensitivity: !s().autoSensitivity })" /> {{ i.t('settings.autoSens') }}</label>
              <label>{{ i.t('settings.sensitivity') }}: {{ s().sensitivityDb }} dBFS
                <input type="range" min="-60" max="0" step="1" [value]="s().sensitivityDb" [disabled]="s().autoSensitivity" (input)="cfg.update({ sensitivityDb: +$any($event.target).value })" />
              </label>
              <p class="muted small">{{ i.t('settings.sensHint') }}</p>
            }

            <label class="sw"><input type="checkbox" [checked]="s().joinSounds" (change)="cfg.update({ joinSounds: !s().joinSounds })" /> {{ i.t('settings.joinSounds') }}</label>
            <label class="sw"><input type="checkbox" [checked]="s().aec" (change)="toggle('aec')" /> {{ i.t('settings.aec') }}</label>
            @if (!s().aec) {
              <p class="warn-banner small">{{ i.t('settings.aecWarn') }}</p>
            }
            <label class="sw"><input type="checkbox" [checked]="s().ns" (change)="toggle('ns')" /> {{ i.t('settings.ns') }}</label>
            <label class="sw"><input type="checkbox" [checked]="s().agc" (change)="toggle('agc')" /> {{ i.t('settings.agc') }}</label>
          } @else {
            <p>{{ i.t('settings.username') }}: <b>{{ auth.user() }}</b></p>
            <label>{{ i.t('settings.displayName') }}
              <input class="txt" type="text" maxlength="32" [value]="nameDraft()" [placeholder]="auth.user() ?? ''" (input)="nameDraft.set($any($event.target).value); nameMsg.set('')" (keydown.enter)="saveName()" />
            </label>
            <div class="row">
              <button class="pri" [disabled]="nameBusy() || nameDraft().trim() === (auth.displayName() ?? '')" (click)="saveName()">{{ i.t('settings.displayNameSave') }}</button>
              <span class="muted small">{{ nameDraft().length }}/32</span>
            </div>
            <p class="muted small">{{ i.t('settings.displayNameHint') }}</p>
            @if (nameMsg()) {
              <p class="small" [class.error]="nameErr()">{{ nameMsg() }}</p>
            }
            <button class="danger" (click)="logout()">{{ i.t('settings.logout') }}</button>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    .overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.7); display: flex; align-items: center; justify-content: center; z-index: 100; }
    .dlg { display: flex; width: min(720px, 94vw); height: min(520px, 90vh); background: #313338; border-radius: 8px; overflow: hidden; }
    aside { width: 200px; background: #2b2d31; padding: 16px 8px; display: flex; flex-direction: column; gap: 2px; flex: none; }
    aside h2 { font-size: 12px; text-transform: uppercase; color: #949ba4; padding: 0 8px; }
    aside button { background: transparent; color: #b5bac1; text-align: left; padding: 6px 8px; }
    aside button:hover { background: #35373c; }
    aside button.on { background: #404249; color: #fff; }
    .content { position: relative; flex: 1; padding: 24px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
    .x { position: absolute; top: 8px; right: 8px; background: transparent; color: #b5bac1; padding: 6px 10px; }
    label { display: flex; flex-direction: column; gap: 6px; width: 100%; font-size: 12px; font-weight: 700; text-transform: uppercase; color: #b5bac1; }
    label.sw { flex-direction: row; align-items: center; gap: 8px; font-size: 14px; text-transform: none; font-weight: 400; color: var(--fg); }
    select { background: #1e1f22; color: var(--fg); border: 0; border-radius: 4px; padding: 8px; font-size: 14px; }
    select:disabled { opacity: 0.5; }
    .txt { background: #1e1f22; color: var(--fg); border: 0; border-radius: 4px; padding: 8px; font-size: 14px; font-weight: 400; text-transform: none; }
    .pri:disabled { opacity: 0.5; cursor: not-allowed; }
    .pri { background: #5865f2; }
    .row { display: flex; align-items: center; gap: 12px; width: 100%; }
    .meter { position: relative; flex: 1; height: 10px; background: #1e1f22; border-radius: 5px; overflow: hidden; }
    .thr { position: absolute; top: 0; bottom: 0; width: 2px; background: #f0b232; }
    h3 { margin: 8px 0 0; font-size: 12px; text-transform: uppercase; color: #b5bac1; }
    .key { background: #1e1f22; border-radius: 4px; padding: 6px 12px; font-family: monospace; }
    input[type=range] { width: 100%; }
    .bar { height: 100%; background: #23a559; transition: width 0.06s linear; }
    p { margin: 0; }
    /* Điện thoại: bottom sheet (full rộng, trượt lên, bo góc trên, cuộn nội dung). Menu bên trái thành thanh tab ngang. */
    @media (max-width: 700px) {
      .overlay { align-items: flex-end; }
      .dlg { flex-direction: column; width: 100%; height: auto; max-height: 85vh; border-radius: 16px 16px 0 0; animation: sheet-up 0.18s ease-out; }
      aside { width: auto; flex-direction: row; align-items: center; gap: 4px; padding: 8px 56px 8px 8px; overflow-x: auto; }
      aside h2 { display: none; }
      aside button { min-height: 44px; padding: 6px 14px; white-space: nowrap; }
      .content { min-height: 0; padding: 16px 16px calc(16px + env(safe-area-inset-bottom)); }
      .x { top: 0; right: 0; min-width: 44px; min-height: 44px; font-size: 18px; }
      select, .txt { min-height: 44px; font-size: 16px; }
      .pri { min-height: 44px; }
    }
    @keyframes sheet-up { from { transform: translateY(100%); } to { transform: translateY(0); } }
    @media (prefers-reduced-motion: reduce) { .dlg { animation: none !important; } }
  `,
})
export class SettingsDialog {
  protected readonly i = inject(I18n);
  protected readonly cfg = inject(AudioSettingsService);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly closed = output<void>();

  protected readonly s = this.cfg.settings;
  protected readonly tab = signal<Tab>('voice');
  protected readonly sinkOk = SINK_SUPPORTED;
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
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: this.cfg.micConstraints() });
    } catch (e) {
      this.testError.set(this.i.t('settings.micError', { error: String(e) }));
      return;
    }
    this.testing.set(true);
    await this.refreshDevices(); // có quyền rồi → có tên thiết bị
    // Nối vào AnalyserNode nhưng KHÔNG nối ra loa: chỉ đo, không nghe lại (tránh hú).
    this.ctx = new AudioContext();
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
    clearInterval(this.timer);
    stopStream(this.stream);
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
    this.testing.set(false);
    this.level.set(0);
  }

  protected async logout(): Promise<void> {
    await this.auth.logout();
    this.closed.emit();
    await this.router.navigate(['/login']);
  }
}
