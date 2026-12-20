import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { ServerMessage, SignalDescription, SignalingService } from '../webrtc/signaling.service';
import { DEFAULT_ICE_SERVERS, PeerLink, stopStream } from '../webrtc/webrtc';

/**
 * TRANG SPIKE V0 (code bỏ đi sau V0, xem docs/ROADMAP.md): đo 4 rủi ro đầu của VOICE.md §10.
 * Chỉ tiếng Việt, không qua i18n (trang vứt đi, không đáng công dịch). Không chứa bí mật nào.
 *
 * Dùng NGUYÊN giao thức Room hiện có: tab A tạo phòng (như trang Share), tab B vào phòng bằng link (như trang View).
 * Âm thanh 2 chiều trên MỘT peer connection.
 */

const SAMPLE_MS = 100;
const NOISE_MS = 5000;
/** Độ trễ cố định ước lượng cho mic capture + encode + playout buffer của thiết bị (VOICE.md §4). */
const FIXED_LATENCY_MS = 50;
const TARGET_LATENCY_MS = 200;

interface Stats {
  rttMs: number | null;
  jitterBufferMs: number | null;
  concealedPct: number | null;
  packetsLost: number | null;
  mouthToEarMs: number | null;
}

function dbfs(rms: number): number {
  return rms > 0 ? 20 * Math.log10(rms) : -100;
}

@Component({
  selector: 'app-voice-spike',
  providers: [SignalingService],
  template: `
    <h1>Spike voice V0</h1>
    <p class="muted small">
      Trang đo thử, sẽ bị xoá sau V0. Tab A: mở <code>/spike/voice</code>. Tab B: mở link A đưa ra (hoặc mở máy khác).
      <b>Dùng tai nghe</b> để tránh hú, hoặc tắt "nghe lại" khi chỉ đo mic.
    </p>

    <section>
      <div class="actions">
        <span>Vai trò: <b>{{ role() }}</b></span>
        <button (click)="start()" [disabled]="started()">Bắt đầu (xin mic + kết nối)</button>
        <span>Signaling: <b>{{ signaling.state() }}</b> · Peer: <b>{{ peerState() }}</b></span>
      </div>
      @if (needPassword()) {
        <form class="actions" (submit)="$event.preventDefault(); submitPassword(pw.value)">
          <input #pw class="link" type="password" placeholder="Mật khẩu phòng" />
          <button type="submit">Gửi</button>
        </form>
      }
      @if (role() === 'A' && link()) {
        <div class="actions"><input class="link mono" readonly [value]="link()" /></div>
      }
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
    </section>

    <section>
      <h2>Mic</h2>
      <div class="actions">
        <label><input type="checkbox" [checked]="aec()" (change)="aec.set(!aec()); reacquire()" /> echoCancellation</label>
        <label><input type="checkbox" [checked]="ns()" (change)="ns.set(!ns()); reacquire()" /> noiseSuppression</label>
        <label><input type="checkbox" [checked]="agc()" (change)="agc.set(!agc()); reacquire()" /> autoGainControl</label>
      </div>
      <div class="actions">
        <select (change)="deviceId.set($any($event.target).value); reacquire()">
          <option value="">(mặc định)</option>
          @for (d of inputs(); track d.deviceId) {
            <option [value]="d.deviceId" [selected]="d.deviceId === deviceId()">{{ d.label || d.deviceId }}</option>
          }
        </select>
        <button (click)="measureNoise()" [disabled]="!micReady() || measuring()">Đo noise floor 5 s</button>
      </div>
      <div class="meter"><div class="bar" [style.width.%]="meterPct()"></div></div>
      <p class="mono">Mức mic: {{ levelDb().toFixed(1) }} dBFS @if (noise()) { · noise floor: min {{ noise()!.min.toFixed(1) }} / avg {{ noise()!.avg.toFixed(1) }} dBFS }</p>
    </section>

    <section>
      <h2>Âm thanh nhận được</h2>
      <audio #remote autoplay [muted]="remoteMuted()"></audio>
      <label><input type="checkbox" [checked]="remoteMuted()" (change)="remoteMuted.set(!remoteMuted())" /> Tắt tiếng loa (không nghe lại)</label>
      <div class="stats">
        <div><span>RTT</span><b>{{ fmt(stats().rttMs, ' ms') }}</b></div>
        <div><span>Jitter buffer / sample</span><b>{{ fmt(stats().jitterBufferMs, ' ms') }}</b></div>
        <div><span>Concealment</span><b>{{ fmt(stats().concealedPct, ' %') }}</b></div>
        <div><span>Packets lost</span><b>{{ fmt(stats().packetsLost, '') }}</b></div>
        <div [class.warn]="overBudget()"><span>Mouth-to-ear ước lượng (RTT/2 + JB + 50)</span><b>{{ fmt(stats().mouthToEarMs, ' ms') }} / {{ target }} ms</b></div>
      </div>
    </section>

    <section>
      <h2>Test bắt âm thanh hệ thống (rủi ro 3)</h2>
      <div class="actions"><button (click)="testSystemAudio()">getDisplayMedia + restrictOwnAudio</button></div>
      <pre class="mono">{{ captureReport() }}</pre>
    </section>

    <section>
      <h2>Cách đo 4 rủi ro (VOICE.md §10)</h2>
      <ol class="small">
        <li><b>1. Một peer connection hai chiều:</b> bấm Bắt đầu ở cả A và B, nói ở một bên, bên kia phải nghe. Peer = connected là đạt.</li>
        <li><b>2. Chất lượng mic + khử ồn:</b> đo noise floor 5 s khi im lặng, lần lượt bật/tắt NS/AEC/AGC, so sánh số và nghe lại.</li>
        <li><b>3. Bắt âm thanh hệ thống:</b> bấm nút test, chọn "Toàn màn hình" kèm "Chia sẻ âm thanh hệ thống"; xem cờ constraint hỗ trợ và settings của track.</li>
        <li><b>4. Độ trễ:</b> nhìn Mouth-to-ear ước lượng trong vài phút, mục tiêu dưới 200 ms; ghi lại RTT, jitter buffer, concealment.</li>
      </ol>
    </section>
  `,
  styles: `
    .meter { height: 10px; background: #0b0d10; border-radius: 5px; overflow: hidden; margin: 6px 0; }
    .bar { height: 100%; background: var(--ok); transition: width 0.08s linear; }
    pre { background: #0b0d10; padding: 8px; border-radius: 6px; white-space: pre-wrap; min-height: 2em; }
    select { background: #0b0d10; color: var(--fg); border: 1px solid #2a2f36; border-radius: 6px; padding: 6px; max-width: 100%; }
  `,
})
export class VoiceSpike {
  protected readonly signaling = inject(SignalingService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  /** B nếu URL có ?join=CODE, ngược lại A. */
  private readonly joinCode = this.route.snapshot.queryParamMap.get('join');
  protected readonly role = signal<'A' | 'B'>(this.joinCode ? 'B' : 'A');
  protected readonly target = TARGET_LATENCY_MS;

  protected readonly started = signal(false);
  protected readonly error = signal('');
  protected readonly needPassword = signal(false);
  protected readonly peerState = signal('chưa có');
  protected readonly roomCode = signal<string | null>(null);
  protected readonly link = computed(() => (this.roomCode() ? `${location.origin}/spike/voice?join=${this.roomCode()}` : ''));

  protected readonly aec = signal(true);
  protected readonly ns = signal(true);
  protected readonly agc = signal(true);
  protected readonly deviceId = signal('');
  protected readonly inputs = signal<MediaDeviceInfo[]>([]);
  protected readonly micReady = signal(false);
  protected readonly levelDb = signal(-100);
  protected readonly meterPct = computed(() => Math.max(0, Math.min(100, ((this.levelDb() + 90) / 90) * 100)));
  protected readonly measuring = signal(false);
  protected readonly noise = signal<{ min: number; avg: number } | null>(null);

  protected readonly remoteMuted = signal(false);
  protected readonly stats = signal<Stats>({ rttMs: null, jitterBufferMs: null, concealedPct: null, packetsLost: null, mouthToEarMs: null });
  protected readonly overBudget = computed(() => (this.stats().mouthToEarMs ?? 0) > TARGET_LATENCY_MS);
  protected readonly captureReport = signal('');

  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private meterTimer: ReturnType<typeof setInterval> | undefined;
  private statsTimer: ReturnType<typeof setInterval> | undefined;
  private noiseSamples: number[] | null = null;

  private peer: PeerLink | null = null;
  private transceiver: RTCRtpTransceiver | null = null;
  private iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private genCounter = 0;
  private password: string | null = null;
  private readonly viewerId = crypto.randomUUID();
  private readonly remoteEl = viewChild<ElementRef<HTMLAudioElement>>('remote');

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => void this.onMessage(m).catch((e) => this.error.set(String(e))));
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(() => this.identify());
    this.destroyRef.onDestroy(() => this.cleanup());
  }

  protected fmt(v: number | null, unit: string): string {
    return v == null ? '–' : `${Math.round(v * 10) / 10}${unit}`;
  }

  protected async start(): Promise<void> {
    this.started.set(true);
    this.error.set('');
    try {
      await this.acquireMic();
    } catch (e) {
      this.error.set(`Không mở được mic: ${e}`);
      this.started.set(false);
      return;
    }
    this.signaling.start();
    this.statsTimer = setInterval(() => void this.pollStats(), 1000);
  }

  private identify(): void {
    const pw = this.password ? { password: this.password } : {};
    if (this.role() === 'A') {
      this.signaling.send({ type: 'create-room', ...pw });
    } else {
      this.signaling.send({ type: 'join-room', code: this.joinCode, viewerId: this.viewerId, connected: false, ...pw });
    }
  }

  protected submitPassword(pw: string): void {
    if (!pw) return;
    this.password = pw;
    this.needPassword.set(false);
    this.identify();
  }

  // ---------- Mic ----------

  private async acquireMic(): Promise<void> {
    const audio: MediaTrackConstraints = {
      echoCancellation: this.aec(),
      noiseSuppression: this.ns(),
      autoGainControl: this.agc(),
      channelCount: 1,
      ...(this.deviceId() ? { deviceId: { exact: this.deviceId() } } : {}),
    };
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    const old = this.micStream;
    this.micStream = stream;
    const track = stream.getAudioTracks()[0];
    // Đổi mic = replaceTrack trên sender hiện có, KHÔNG đàm phán lại (VOICE.md §5).
    await this.transceiver?.sender.replaceTrack(track);
    stopStream(old);
    this.wireMeter(stream);
    this.micReady.set(true);
    // Nhãn thiết bị chỉ có sau khi được cấp quyền mic.
    this.inputs.set((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'));
  }

  protected reacquire(): void {
    if (!this.micStream) return;
    this.acquireMic().catch((e) => this.error.set(`Đổi mic lỗi: ${e}`));
  }

  private wireMeter(stream: MediaStream): void {
    this.audioCtx ??= new AudioContext();
    this.analyser?.disconnect();
    const src = this.audioCtx.createMediaStreamSource(stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 2048;
    src.connect(this.analyser); // không nối ra loa: chỉ đo
    const buf = new Float32Array(this.analyser.fftSize);
    clearInterval(this.meterTimer);
    this.meterTimer = setInterval(() => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const db = dbfs(Math.sqrt(sum / buf.length));
      this.levelDb.set(db);
      this.noiseSamples?.push(db);
    }, SAMPLE_MS);
  }

  protected measureNoise(): void {
    this.noise.set(null);
    this.measuring.set(true);
    this.noiseSamples = [];
    setTimeout(() => {
      const s = this.noiseSamples ?? [];
      this.noiseSamples = null;
      this.measuring.set(false);
      if (s.length) this.noise.set({ min: Math.min(...s), avg: s.reduce((a, b) => a + b, 0) / s.length });
    }, NOISE_MS);
  }

  // ---------- Signaling + WebRTC ----------

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'room-created':
        this.roomCode.set(msg.code);
        this.iceServers = msg.iceServers?.length ? msg.iceServers : DEFAULT_ICE_SERVERS;
        // Báo "đang phát" để server coi phòng LIVE giống trang Share (tin nhỏ, vô hại nếu server không cần).
        this.signaling.send({ type: 'stream-started' });
        break;
      case 'joined':
        this.iceServers = msg.iceServers?.length ? msg.iceServers : DEFAULT_ICE_SERVERS;
        break;
      case 'viewer-joined':
        if (this.role() === 'A') await this.offerTo(msg.viewerId);
        break;
      case 'offer':
        await this.acceptOffer(msg.data);
        break;
      case 'answer': {
        const p = this.peer;
        if (!p || msg.data.gen !== p.gen || p.pc.signalingState !== 'have-local-offer') return;
        await p.setRemoteDescription(msg.data);
        break;
      }
      case 'ice-candidate': {
        const p = this.peer;
        if (!p || msg.data.gen !== p.gen) return;
        await p.addIceCandidate(msg.data).catch((e) => console.warn('addIceCandidate', e));
        break;
      }
      case 'error':
        if (msg.code.startsWith('AUTH_')) {
          this.needPassword.set(true);
          this.password = null;
          if (msg.code !== 'AUTH_REQUIRED') this.error.set(msg.message);
          return;
        }
        this.error.set(`${msg.code}: ${msg.message}`);
        break;
    }
  }

  private newPeer(gen: number, to?: string): PeerLink {
    this.peer?.close();
    const peer = new PeerLink(this.iceServers, gen);
    this.peer = peer;
    peer.pc.addEventListener('track', (e) => {
      const el = this.remoteEl()?.nativeElement;
      if (el) el.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    });
    peer.pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) this.signaling.send({ type: 'ice-candidate', ...(to ? { to } : {}), data: { ...e.candidate.toJSON(), gen } });
    });
    peer.pc.addEventListener('connectionstatechange', () => this.peerState.set(peer.pc.connectionState));
    return peer;
  }

  /** A: tạo offer với 1 transceiver sendrecv mang mic. */
  private async offerTo(viewerId: string): Promise<void> {
    const peer = this.newPeer(++this.genCounter, viewerId);
    const track = this.micStream!.getAudioTracks()[0];
    this.transceiver = peer.pc.addTransceiver(track, { direction: 'sendrecv' });
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'offer', to: viewerId, data: { ...peer.pc.localDescription!.toJSON(), gen: peer.gen } });
  }

  /** B: nhận offer, dùng lại transceiver audio có sẵn thay vì thêm mới. */
  private async acceptOffer(offer: SignalDescription): Promise<void> {
    const peer = this.newPeer(offer.gen);
    await peer.setRemoteDescription(offer);
    // Làm TƯỜNG MINH: lấy đúng transceiver audio của m-line A đã mở, gắn mic vào sender của nó và đổi
    // direction recvonly → sendrecv TRƯỚC khi tạo answer. (pc.addTrack lúc này cũng sẽ tái dùng transceiver đó
    // theo quy tắc ngầm của spec, nhưng gọi addTrack TRƯỚC setRemoteDescription thì nó tạo transceiver thứ hai
    // → m-line thừa, phải renegotiate. Cách tường minh không phụ thuộc thứ tự gọi.)
    const t = peer.pc.getTransceivers().find((x) => x.receiver.track.kind === 'audio');
    if (!t) throw new Error('Offer không có m-line audio');
    this.transceiver = t;
    await t.sender.replaceTrack(this.micStream!.getAudioTracks()[0]);
    t.direction = 'sendrecv';
    await peer.pc.setLocalDescription();
    this.signaling.send({ type: 'answer', data: { ...peer.pc.localDescription!.toJSON(), gen: peer.gen } });
  }

  // ---------- Stats ----------

  private async pollStats(): Promise<void> {
    const pc = this.peer?.pc;
    if (!pc) return;
    const report = await pc.getStats();
    let rtt: number | null = null;
    let jb: number | null = null;
    let concealed: number | null = null;
    let lost: number | null = null;
    report.forEach((s) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
      if (s.type === 'inbound-rtp' && s.kind === 'audio') {
        if (s.jitterBufferEmittedCount > 0) jb = (s.jitterBufferDelay / s.jitterBufferEmittedCount) * 1000;
        if (s.totalSamplesReceived > 0) concealed = (s.concealedSamples / s.totalSamplesReceived) * 100;
        lost = s.packetsLost ?? null;
      }
    });
    const m2e = rtt != null && jb != null ? (rtt as number) / 2 + (jb as number) + FIXED_LATENCY_MS : null;
    this.stats.set({ rttMs: rtt, jitterBufferMs: jb, concealedPct: concealed, packetsLost: lost, mouthToEarMs: m2e });
  }

  // ---------- System audio capture (rủi ro 3) ----------

  protected async testSystemAudio(): Promise<void> {
    const lines: string[] = [];
    const sup = navigator.mediaDevices.getSupportedConstraints() as Record<string, unknown>;
    lines.push(`supported.restrictOwnAudio = ${sup['restrictOwnAudio']}`);
    lines.push(`supported.suppressLocalAudioPlayback = ${sup['suppressLocalAudioPlayback']}`);
    this.captureReport.set(lines.join('\n'));
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
        restrictOwnAudio: true,
        suppressLocalAudioPlayback: true,
      } as any);
      const tracks = stream.getAudioTracks();
      lines.push(`audio tracks: ${tracks.length}`);
      for (const t of tracks) lines.push(`label="${t.label}" settings=${JSON.stringify(t.getSettings())}`);
    } catch (e) {
      lines.push(`Lỗi: ${e}`);
    } finally {
      stopStream(stream);
    }
    this.captureReport.set(lines.join('\n'));
  }

  private cleanup(): void {
    clearInterval(this.meterTimer);
    clearInterval(this.statsTimer);
    this.peer?.close();
    stopStream(this.micStream);
    void this.audioCtx?.close();
  }
}
