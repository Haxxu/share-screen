import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../auth/auth.service';
import { I18n } from '../i18n/i18n.service';
import { ServerMessage, SignalCandidate, SignalDescription, SignalingService } from '../webrtc/signaling.service';
import { DEFAULT_ICE_SERVERS } from '../webrtc/webrtc';
import { AudioOut } from './audio-out';
import { AudioSettingsService } from './audio-settings.service';
import { MicEngine, SPEAK_HOLD_MS } from './mic-engine';
import { MicRecovery } from './mic-recovery';
import { isPhone } from './stream/watch-quality';
import { MAX_REBUILDS, PeerDetail, PeerHost, PeerSample, VoicePeer } from './voice-peer';
import { CLOSE_VOICE_REPLACED, PeerStatus, VOICE_PC, VoiceChannelInfo, VoiceJoinedMessage, VoiceMember, VoiceServerInfo } from './voice-protocol';
import { VoiceControlsService } from './voice-controls.service';

const CHANNEL_KEY = 'voice.channel';
/** audioLevel (tuyến tính 0..1) trên mức này coi là đang nói (~ -40 dBFS). */
const REMOTE_SPEAK_LEVEL = 0.01;
const SPEAK_POLL_MS = 100;
const PING_POLL_MS = 2_000;
/** Hệ điều hành tắt mic quá chừng này mà chưa trả lại → thử mở lại. */
const MUTE_REACQUIRE_MS = 5_000;
/** Server giữ thành viên mất kết nối 20 s (VD11): peer của người "biến mất khỏi danh sách" giữ thêm chừng đó. */
const ORPHAN_GRACE_MS = 25_000;

export type VoicePhase = 'idle' | 'joining' | 'joined' | 'replaced';

export interface RosterEntry extends VoiceMember {
  isMe: boolean;
  status: PeerStatus;
  speaking: boolean;
}

export interface VoiceNotice {
  kind: 'error' | 'warn';
  text: string;
}

/**
 * Toàn bộ logic voice của MỘT tab (VOICE.md §5). Provide ở cấp Shell, cạnh SignalingService của nó.
 *
 *  - Full-mesh: mỗi thành viên khác một VoicePeer. Người MỚI vào gọi (offer) cho người đã có (VD5):
 *    voice-joined → mình offer cho mọi người trong danh sách; voice-member-joined → mình chờ offer.
 *  - Một track mic duy nhất dùng chung mọi sender; nói hay không = track.enabled (MicEngine).
 *  - Mọi thứ chỉ chạy trong khi đang ở trong kênh: rời kênh/đóng trang thì tắt mic, đóng peer, đóng AudioContext.
 */
@Injectable()
export class VoiceService {
  private readonly signaling = inject(SignalingService);
  private readonly auth = inject(AuthService);
  private readonly i = inject(I18n);
  private readonly cfg = inject(AudioSettingsService);
  private readonly controls = inject(VoiceControlsService);

  readonly servers = signal<VoiceServerInfo[]>([]);
  readonly phase = signal<VoicePhase>('idle');
  /** Kênh mình đang ở (hoặc đang vào). */
  readonly channelId = signal<string | null>(null);
  /** Sau khi tải lại trang: kênh đang ở trước đó, chờ bấm "Vào lại" (autoplay policy cần một cú bấm). */
  readonly rejoinChannel = signal<string | null>(sessionStorage.getItem(CHANNEL_KEY));
  readonly peerStatus = signal<Record<string, PeerStatus>>({});
  readonly speaking = signal<ReadonlySet<string>>(new Set());
  readonly pingMs = signal<number | null>(null);
  readonly transmitting = signal(false);
  readonly notice = signal<VoiceNotice | null>(null);
  /** Mic không mở được: đang ở chế độ chỉ nghe. */
  readonly receiveOnly = signal(false);
  /** Hệ điều hành đang tạm lấy mic (cuộc gọi điện thoại…). */
  readonly micPaused = computed(() => this.micEngine()?.systemMuted() ?? false);

  /** username → displayName mới nhất từ voice-servers (chỉ người có tên hiển thị). */
  private readonly displayNames = computed(() => {
    const map = new Map<string, string>();
    for (const s of this.servers()) for (const c of s.channels) for (const m of c.members) if (m.displayName) map.set(m.username, m.displayName);
    return map;
  });

  /**
   * Đồng bộ tên của MÌNH từ server: đổi tên ở tab/máy khác thì AuthService ở tab này không biết. Mỗi lần
   * voice-servers có mình trong một kênh, lấy tên đó làm chuẩn (null = đã xoá tên).
   */
  private readonly syncOwnName = effect(() => {
    const me = this.auth.user();
    if (!me) return;
    for (const s of this.servers()) for (const c of s.channels) for (const m of c.members) {
      if (m.username === me) {
        const name = m.displayName ?? null;
        untracked(() => {
          if (this.auth.displayName() !== name) this.auth.displayName.set(name);
        });
        return;
      }
    }
  });

  /**
   * V5: tên để HIỂN THỊ cho một người, lùi về username. Mọi nơi hiện người đều gọi hàm này và đặt username vào `title`
   * (chống giả mạo, VD18). Của MÌNH lấy từ AuthService để đổi tên xong thấy ngay, không đợi server đẩy lại
   * (syncOwnName ở trên giữ nó khớp khi tên được đổi từ nơi khác).
   */
  nameOf(username: string): string {
    if (username === this.auth.user()) return this.auth.displayName() || username;
    return this.displayNames().get(username) ?? username;
  }

  readonly currentChannel = computed<VoiceChannelInfo | undefined>(() => {
    const id = this.channelId();
    if (!id) return undefined;
    for (const s of this.servers()) {
      const c = s.channels.find((x) => x.id === id);
      if (c) return c;
    }
    return undefined;
  });

  readonly channelName = computed(() => this.currentChannel()?.name ?? this.channelId() ?? '');
  readonly rejoinName = computed(() => {
    const id = this.rejoinChannel();
    for (const s of this.servers()) for (const c of s.channels) if (c.id === id) return c.name;
    return id ?? '';
  });

  /** Thành viên của kênh mình đang ở (gồm cả mình, mình đứng đầu). */
  readonly roster = computed<RosterEntry[]>(() => {
    const ch = this.currentChannel();
    const me = this.auth.user();
    if (!ch || !me || this.phase() === 'idle') return [];
    const speaking = this.speaking();
    const status = this.peerStatus();
    const others = ch.members
      .filter((m) => m.username !== me)
      .map((m) => ({ ...m, isMe: false, status: status[m.username] ?? ('connecting' as PeerStatus), speaking: speaking.has(m.username) }));
    const mine: RosterEntry = {
      username: me,
      // Trạng thái của MÌNH lấy từ nút bấm cục bộ cho phản hồi tức thì, không đợi server dội lại.
      muted: this.controls.micMuted(),
      deafened: this.controls.deafened(),
      connected: true,
      isMe: true,
      live: ch.members.find((x) => x.username === me)?.live ?? false,
      watchers: ch.members.find((x) => x.username === me)?.watchers ?? 0,
      status: 'connected',
      speaking: speaking.has(me),
    };
    return [mine, ...others];
  });

  private out: AudioOut | null = null;
  private mic: MicEngine | null = null;
  private readonly micEngine = signal<MicEngine | null>(null);
  private recovery: MicRecovery | null = null;
  private audioWake: AbortController | null = null;
  /** Công khai (chỉ đọc từ ngoài): StreamService (V4) dùng cùng bộ STUN/TURN mà server cấp khi vào kênh. */
  iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private readonly peers = new Map<string, VoicePeer>();
  /** Gen cao nhất từng dùng với mỗi người: gen mới luôn lớn hơn, kể cả sau khi peer cũ đã đóng. */
  private readonly lastGen = new Map<string, number>();
  private readonly rebuilds = new Map<string, number>();
  private readonly orphans = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastSpoke = new Map<string, number>();
  private joining = false;
  private speakTimer: ReturnType<typeof setInterval> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private visListener: (() => void) | undefined;
  private lastRejoinNudge = 0;
  private kickSentAt = 0;
  private micKeyApplied = '';

  private readonly host: PeerHost = {
    send: (type, to, data) => void this.signaling.send({ type, to, data }),
    micTrack: () => this.mic?.track ?? null,
    onStatus: (user, peer, status) => {
      if (this.peers.get(user) !== peer) return;
      this.peerStatus.update((m) => ({ ...m, [user]: status }));
      if (status === 'connected') this.rebuilds.delete(user);
    },
    onStream: (user, peer, stream) => {
      if (this.peers.get(user) === peer) this.out?.attach(user, stream, this.cfg.volumeOf(user));
    },
    onRebuild: (user, peer) => this.rebuild(user, peer),
  };

  constructor() {
    this.signaling.messages$.pipe(takeUntilDestroyed()).subscribe((m) => this.onMessage(m));
    this.signaling.opened$.pipe(takeUntilDestroyed()).subscribe(({ reconnect }) => {
      // Mỗi lần (nối lại) mở được socket phải hỏi lại: server không nhớ socket mới đã đăng ký nhận cập nhật.
      this.signaling.send({ type: 'voice-servers' });
      // V3: đang trong kênh mà rớt signaling → báo "mình vẫn còn peer đang chạy" (connected: true) để server
      // giữ chỗ và không bắt mọi người dựng lại từ đầu.
      const ch = this.channelId();
      if (reconnect && ch && this.phase() !== 'idle' && this.phase() !== 'replaced') {
        this.signaling.send({ type: 'voice-join', channel: ch, connected: true });
      }
    });

    // 4001 = vừa vào voice ở tab khác: tab này dừng hẳn (SignalingService không nối lại với mã này).
    effect(() => {
      if (this.signaling.closeCode() === CLOSE_VOICE_REPLACED) untracked(() => this.onReplaced());
    });

    // Mute/deafen: ghi vào mic + loa ngay, rồi báo server để người khác thấy biểu tượng.
    effect(() => {
      const off = this.controls.micOff();
      const deaf = this.controls.deafened();
      this.controls.micMuted();
      untracked(() => {
        // Bấm bật mic khi đang chỉ-nghe = người dùng muốn thử lại (vd vừa cấp quyền trong Cài đặt Android).
        if (!off && this.receiveOnly()) void this.recovery?.userRetry();
        this.mic?.setOff(off);
        this.out?.setDeafened(deaf);
        if (this.phase() === 'joined') this.sendState();
      });
    });

    // Đổi thiết bị vào / AEC / NS / AGC giữa cuộc gọi: mở lại mic rồi replaceTrack, không đàm phán lại.
    const micKey = computed(() => {
      const s = this.cfg.settings();
      return `${s.inputDeviceId}|${s.aec}|${s.ns}|${s.agc}`;
    });
    effect(() => {
      const key = micKey();
      untracked(() => {
        if (!this.mic || key === this.micKeyApplied) return;
        this.micKeyApplied = key;
        void this.recovery?.userRetry(); // một hàng đợi chung với tự mở lại: không chồng getUserMedia
      });
    });

    // Đổi loa giữa cuộc gọi.
    const outKey = computed(() => this.cfg.settings().outputDeviceId);
    effect(() => {
      const id = outKey();
      untracked(() => void this.out?.setOutput(id));
    });

    const onDeviceChange = () => {
      void this.checkOutputStillThere();
      if (this.mic && !this.mic.track) this.recovery?.retry(); // vừa cắm mic
    };
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);

    inject(DestroyRef).onDestroy(() => {
      navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange);
      this.leave(); // đóng tab/rời /app: tắt mic, đóng peer, báo server
    });
  }

  // ---------- Vào / rời ----------

  /** Gọi từ một cú bấm của người dùng: AudioContext chỉ resume được trong thao tác người dùng. */
  async join(channelId: string): Promise<void> {
    if (this.phase() === 'replaced' || this.joining || this.channelId() === channelId) return;
    if (this.signaling.state() !== 'open') {
      this.notice.set({ kind: 'error', text: this.i.t('voice.err.offline') });
      return;
    }
    this.joining = true;
    try {
      this.notice.set(null);
      this.ensureAudio(); // đồng bộ, TRƯỚC mọi await (còn trong cú bấm)
      if (this.channelId()) this.resetPeers(); // chuyển kênh: server tự đưa mình ra khỏi kênh cũ
      this.channelId.set(channelId);
      this.phase.set('joining');
      await this.ensureMic();
      if (this.channelId() !== channelId || this.phase() !== 'joining') return; // đã rời trong lúc chờ quyền mic
      sessionStorage.setItem(CHANNEL_KEY, channelId);
      this.rejoinChannel.set(null);
      if (!this.signaling.send({ type: 'voice-join', channel: channelId, connected: false })) {
        this.failJoin(this.i.t('voice.err.offline'));
      }
    } finally {
      this.joining = false;
    }
  }

  /** Nút "Vào lại" sau khi tải lại trang. */
  rejoin(): Promise<void> {
    const ch = this.rejoinChannel();
    return ch ? this.join(ch) : Promise.resolve();
  }

  /** @param notify false khi server đã tự đưa mình ra (bị kick): không gửi voice-leave thừa. */
  leave(notify = true): void {
    if (notify && this.channelId() && this.phase() !== 'replaced') this.signaling.send({ type: 'voice-leave' });
    this.resetPeers();
    this.shutdownMedia();
    this.channelId.set(null);
    if (this.phase() !== 'replaced') this.phase.set('idle');
    sessionStorage.removeItem(CHANNEL_KEY);
    this.rejoinChannel.set(null);
  }

  /** V5 (admin): mời người khác ra khỏi kênh. Server kiểm tra quyền và cùng kênh; sai thì trả FORBIDDEN/NO_TARGET. */
  kick(username: string): void {
    this.kickSentAt = Date.now();
    this.signaling.send({ type: 'voice-kick', username });
  }

  /** Số liệu từng peer cho panel thống kê. `prev` do panel giữ (mẫu lần trước để tính kbps); trả mẫu mới. */
  async peerDetails(prev: Map<string, PeerSample>): Promise<PeerDetail[]> {
    const out = await Promise.all(
      [...this.peers.values()]
        .filter((p) => !p.isClosed)
        .map((p) => p.detail(prev.get(p.user)).then((r) => ({ user: p.user, ...r }), () => null)),
    );
    const list: PeerDetail[] = [];
    for (const r of out) {
      if (!r) continue;
      prev.set(r.user, r.sample);
      list.push(r.detail);
    }
    return list;
  }

  dismissNotice(): void {
    this.notice.set(null);
  }

  setUserVolume(user: string, v: number): void {
    this.cfg.setVolume(user, v);
    this.out?.setVolume(user, this.cfg.volumeOf(user));
  }

  private failJoin(text: string): void {
    this.notice.set({ kind: 'error', text });
    this.leave();
  }

  // ---------- Âm thanh ----------

  private ensureAudio(): void {
    if (this.out) {
      this.out.resume();
      return;
    }
    this.out = new AudioOut();
    this.out.setDeafened(this.controls.deafened());
    void this.out.setOutput(this.cfg.settings().outputDeviceId);
    this.mic = new MicEngine(this.cfg, this.out.ctx, (what) => this.onMicTrouble(what));
    this.micEngine.set(this.mic);
    this.recovery = new MicRecovery({ attempt: () => this.openMic(), failed: (e) => this.micFailed(e) });
    this.listenAudioWake();
    this.mic.setOff(this.controls.micOff());
    this.mic.listen();
    const s = this.cfg.settings();
    this.micKeyApplied = `${s.inputDeviceId}|${s.aec}|${s.ns}|${s.agc}`;
  }

  private async ensureMic(): Promise<void> {
    if (!this.mic || this.mic.track) return;
    await this.recovery?.userRetry();
  }

  /** Một lần mở mic (do MicRecovery gọi, không bao giờ chạy chồng nhau). */
  private async openMic(): Promise<boolean> {
    const mic = this.mic;
    if (!mic || this.phase() === 'idle') return true;
    const releaseFirst = !mic.track || mic.track.readyState === 'ended' || isPhone();
    const { fellBack } = await mic.reacquire(releaseFirst);
    if (this.mic !== mic) return true;
    this.receiveOnly.set(false);
    if (fellBack) this.notice.set({ kind: 'warn', text: this.i.t('voice.warn.micFallback') });
    else if (this.notice()?.text.startsWith(this.i.t('voice.warn.micError'))) this.notice.set(null);
    await this.sendMicToPeers();
    return !mic.systemMuted();
  }

  /** Trả true = nên tự thử lại. */
  private micFailed(e: unknown): boolean {
    console.warn('Mở mic lỗi', e);
    const stillWorking = !!this.mic?.track && this.mic.track.readyState === 'live';
    // Từ chối quyền / không có mic: vẫn ở trong kênh để NGHE (receive-only).
    if (!stillWorking) {
      this.receiveOnly.set(true);
      void this.sendMicToPeers();
    }
    const name = e instanceof DOMException ? e.name : '';
    const denied = isPhone() ? 'voice.warn.micDeniedPhone' : 'voice.warn.micDenied';
    const key = name === 'NotAllowedError' || name === 'SecurityError' ? denied : name === 'NotFoundError' ? 'voice.warn.micNone' : 'voice.warn.micError';
    this.notice.set({ kind: 'warn', text: this.i.t(key) });
    // Còn mic cũ chạy tốt (đổi thiết bị lỗi) thì thôi; không có thiết bị thì chờ devicechange.
    return !stillWorking && name !== 'NotFoundError';
  }

  /** Peer tạo SAU lúc này tự lấy track mới qua host.micTrack(). */
  private async sendMicToPeers(): Promise<void> {
    const track = this.mic?.track ?? null;
    await Promise.all([...this.peers.values()].filter((p) => !p.isClosed).map((p) => p.replaceMic(track).catch((e) => console.warn('replaceTrack lỗi', e))));
  }

  private onMicTrouble(what: 'ended' | 'muted' | 'unmuted'): void {
    if (what === 'ended') {
      this.notice.set({ kind: 'warn', text: this.i.t('voice.warn.micLost') });
      this.recovery?.retry();
    } else if (what === 'muted') {
      this.recovery?.later(MUTE_REACQUIRE_MS);
    } else if (this.mic?.track?.readyState === 'live') {
      this.recovery?.settled();
    }
  }

  /**
   * Điện thoại hay "ngắt" AudioContext (cuộc gọi, chuyển app): cả bộ đo mic lẫn tiếng người khác đều câm.
   * Đánh thức lại khi trang hiện, khi trạng thái đổi và khi người dùng chạm vào màn hình.
   */
  private listenAudioWake(): void {
    this.audioWake?.abort();
    this.audioWake = new AbortController();
    const { signal } = this.audioWake;
    const wake = () => {
      this.out?.resume();
      this.mic?.evaluate();
    };
    this.out?.ctx.addEventListener('statechange', wake, { signal });
    document.addEventListener('pointerdown', wake, { signal, capture: true });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) return;
        wake();
        const mic = this.mic;
        if (mic && (!mic.track || mic.track.readyState === 'ended' || mic.systemMuted())) this.recovery?.retry();
      },
      { signal },
    );
  }

  /** Nút giữ-để-nói (cảm ứng). */
  setTalk(held: boolean, immediate = false): void {
    this.mic?.setTalk(held, immediate);
    this.transmitting.set(this.mic?.transmitting() ?? false); // không đợi vòng đo: nút phải sáng ngay
  }

  private async checkOutputStillThere(): Promise<void> {
    const id = this.cfg.settings().outputDeviceId;
    if (!id || !this.out) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (!devices.some((d) => d.kind === 'audiooutput' && d.deviceId === id)) {
      this.notice.set({ kind: 'warn', text: this.i.t('voice.warn.outLost') });
      void this.out.setOutput('');
    }
  }

  private shutdownMedia(): void {
    this.stopTimers();
    if (this.visListener) document.removeEventListener('visibilitychange', this.visListener);
    this.visListener = undefined;
    this.recovery?.cancel();
    this.recovery = null;
    this.audioWake?.abort();
    this.audioWake = null;
    this.mic?.dispose(); // tắt mic thật: đèn mic của Chrome phải tắt
    this.mic = null;
    this.micEngine.set(null);
    this.out?.close();
    this.out = null;
    this.speaking.set(new Set());
    this.lastSpoke.clear();
    this.pingMs.set(null);
    this.transmitting.set(false);
    this.receiveOnly.set(false);
  }

  private onReplaced(): void {
    this.resetPeers();
    this.shutdownMedia();
    this.channelId.set(null);
    this.phase.set('replaced');
    sessionStorage.removeItem(CHANNEL_KEY);
    this.rejoinChannel.set(null);
  }

  // ---------- Tin từ server ----------

  private onMessage(m: ServerMessage): void {
    switch (m.type) {
      case 'voice-servers':
        this.servers.set(m.servers);
        break;
      case 'voice-joined':
        if (m.channel === this.channelId()) this.onJoined(m);
        break;
      case 'voice-member-joined':
        if (m.channel === this.channelId()) this.onMemberJoined(m);
        break;
      case 'voice-member-left':
        if (m.channel === this.channelId()) {
          // Chuông CHỈ khi đã ở trạng thái 'joined' (không phải lúc đang vào) và không phải chính mình.
          if (this.phase() === 'joined' && m.username !== this.auth.user()) this.playChime('leave');
          this.dropPeer(m.username, true);
        }
        break;
      case 'voice-kicked':
        this.onKicked(m.by);
        break;
      case 'voice-state':
        // Server cũng đẩy voice-servers; vá ngay để biểu tượng đổi không đợi.
        this.servers.update((list) =>
          list.map((s) => ({ ...s, channels: s.channels.map((c) => (c.id !== this.channelId() ? c : { ...c, members: c.members.map((x) => (x.username === m.username ? { ...x, muted: m.muted, deafened: m.deafened } : x)) })) })),
        );
        break;
      case 'offer':
        this.onOffer(m.from, m.data);
        break;
      case 'answer':
        this.onAnswer(m.from, m.data);
        break;
      case 'ice-candidate':
        this.onCandidate(m.from, m.data);
        break;
      case 'error':
        this.onError(m.code, m.message);
        break;
    }
  }

  private onJoined(m: VoiceJoinedMessage): void {
    this.iceServers = m.iceServers?.length ? m.iceServers : DEFAULT_ICE_SERVERS;
    this.phase.set('joined');
    this.sendState();
    this.startLoops();
    const listed = new Set(m.members.map((x) => x.username));
    for (const member of m.members) {
      this.clearOrphan(member.username);
      const cur = this.peers.get(member.username);
      // Nối lại sau khi rớt signaling: peer đang chạy tốt thì GIỮ NGUYÊN (âm thanh không bị ngắt).
      if (cur && !cur.isClosed && cur.status === 'connected') continue;
      this.offerTo(member.username);
    }
    // Có peer mà server không còn liệt kê (server vừa restart, người đó chưa kịp vào lại): đừng đóng ngay,
    // chờ hết thời gian ân hạn của server. Nếu họ vào lại, voice-member-joined sẽ xoá hẹn giờ này.
    for (const user of this.peers.keys()) {
      if (!listed.has(user) && !this.orphans.has(user)) {
        this.orphans.set(
          user,
          setTimeout(() => this.dropPeer(user, true), ORPHAN_GRACE_MS),
        );
      }
    }
  }

  /**
   * Bị admin kick: giống Disconnect nhưng KHÔNG gửi voice-leave (server đã đưa mình ra). Socket vẫn mở nên vào lại được.
   * StreamService tự dọn khi channelId về null. Tên người kick lấy TRƯỚC khi dọn (còn danh sách).
   */
  private onKicked(by: string): void {
    if (!this.channelId()) return;
    const name = this.nameOf(by);
    this.leave(false);
    this.notice.set({ kind: 'warn', text: this.i.t('voice.kicked', { name }) });
  }

  /** Chuông vào/rời: bỏ qua khi tắt trong Cài đặt; deafen thì AudioOut tự câm. */
  private playChime(kind: 'join' | 'leave'): void {
    if (this.cfg.settings().joinSounds) this.out?.chime(kind);
  }

  private onMemberJoined(m: VoiceMember): void {
    // Chuông: chỉ khi mình đã vào xong (phase 'joined'), người khác (không phải mình), và họ vào MỚI
    // (connected=false). connected=true là họ chỉ nối lại signaling, không phải "vừa vào".
    if (this.phase() === 'joined' && m.username !== this.auth.user() && !m.connected) this.playChime('join');
    this.clearOrphan(m.username);
    // connected=false: họ vào MỚI (không còn peer nào, gen của họ bắt đầu lại từ 1) → bỏ peer cũ và quên gen
    // để offer sắp tới không bị coi là cũ. connected=true: họ nối lại signaling, peer cũ có thể vẫn tốt → giữ.
    if (!m.connected) this.dropPeer(m.username, true);
    // Không làm gì thêm: CHỜ offer của họ.
  }

  private onError(code: string, message: string): void {
    switch (code) {
      case 'CHANNEL_FULL':
      case 'CHANNEL_NOT_FOUND':
        this.failJoin(this.i.error(code, message));
        break;
      case 'NOT_IN_CHANNEL': {
        // Server không nhớ mình trong kênh (vd restart): vào lại không cần dựng lại peer. Chặn lặp bằng khoảng nghỉ.
        const ch = this.channelId();
        const now = Date.now();
        if (ch && this.phase() === 'joined' && now - this.lastRejoinNudge > 3_000) {
          this.lastRejoinNudge = now;
          this.signaling.send({ type: 'voice-join', channel: ch, connected: true });
        }
        break;
      }
      case 'FORBIDDEN':
        this.notice.set({ kind: 'error', text: this.i.error(code, message) });
        break;
      case 'BAD_MESSAGE':
        // Các tính năng khác cũng có thể gây BAD_MESSAGE (stream bỏ qua im lặng): chỉ báo khi ngay sau lần kick.
        if (Date.now() - this.kickSentAt < 3_000) this.notice.set({ kind: 'error', text: this.i.error(code, message) });
        break;
      case 'NO_TARGET':
        // Thường là người vừa thoát (bỏ qua), trừ khi mình vừa bấm kick: báo cho admin biết.
        if (Date.now() - this.kickSentAt < 3_000) this.notice.set({ kind: 'warn', text: this.i.error(code, message) });
        break;
      default:
        break; // AUTH_REQUIRED (Shell xử lý): bỏ qua
    }
  }

  // ---------- Peer ----------

  private createPeer(user: string, gen: number, weOffered: boolean): VoicePeer {
    this.peers.get(user)?.close(); // không bao giờ để hai peer sống cho một người
    this.out?.detach(user);
    const peer = new VoicePeer(user, gen, weOffered, this.iceServers, this.host);
    this.peers.set(user, peer);
    this.lastGen.set(user, Math.max(this.lastGen.get(user) ?? 0, gen));
    this.peerStatus.update((s) => ({ ...s, [user]: 'connecting' }));
    return peer;
  }

  private offerTo(user: string): void {
    const gen = (this.lastGen.get(user) ?? 0) + 1;
    const peer = this.createPeer(user, gen, true);
    peer.offer().catch((e) => console.warn('offer lỗi', e));
  }

  /** Bên gọi hết cách chữa tại chỗ: bỏ peer, dựng peer mới gen+1 (có giới hạn số lần). */
  private rebuild(user: string, peer: VoicePeer): void {
    if (this.peers.get(user) !== peer) return;
    const n = (this.rebuilds.get(user) ?? 0) + 1;
    if (n > MAX_REBUILDS) {
      peer.close();
      this.peerStatus.update((s) => ({ ...s, [user]: 'failed' }));
      return;
    }
    this.rebuilds.set(user, n);
    this.peerStatus.update((s) => ({ ...s, [user]: 'reconnecting' }));
    this.offerTo(user);
    this.peerStatus.update((s) => ({ ...s, [user]: 'reconnecting' }));
  }

  private dropPeer(user: string, forgetGen: boolean): void {
    this.clearOrphan(user);
    this.peers.get(user)?.close();
    this.peers.delete(user);
    this.out?.detach(user);
    this.rebuilds.delete(user);
    this.lastSpoke.delete(user);
    if (forgetGen) this.lastGen.delete(user);
    this.peerStatus.update((s) => {
      const { [user]: _gone, ...rest } = s;
      return rest;
    });
  }

  private resetPeers(): void {
    for (const user of [...this.peers.keys()]) this.dropPeer(user, true);
    for (const t of this.orphans.values()) clearTimeout(t);
    this.orphans.clear();
    this.lastGen.clear();
    this.rebuilds.clear();
  }

  private clearOrphan(user: string): void {
    const t = this.orphans.get(user);
    if (t) clearTimeout(t);
    this.orphans.delete(user);
  }

  // ---------- Signaling giữa hai thành viên ----------

  private onOffer(from: string, d: SignalDescription): void {
    if (!this.accepts(d)) return;
    const cur = this.peers.get(from);
    if (cur && !cur.isClosed) {
      // ICE restart của bên gọi: cùng gen, trả lời trên peer hiện có.
      if (d.gen === cur.gen && d.iceRestart && !cur.weOffered) {
        cur.acceptOffer(d).catch((e) => console.warn('answer (ICE restart) lỗi', e));
        return;
      }
      if (d.gen <= cur.gen) return; // offer cũ hoặc lặp
    }
    // Chưa có peer, hoặc gen MỚI hơn: đóng cái cũ rồi trả lời trên peer mới.
    this.clearOrphan(from);
    const peer = this.createPeer(from, d.gen, false);
    peer.acceptOffer(d).catch((e) => console.warn('answer lỗi', e));
  }

  private onAnswer(from: string, d: SignalDescription): void {
    const p = this.peers.get(from);
    if (!this.accepts(d) || !p || p.gen !== d.gen) return; // answer của kết nối đã bỏ
    p.acceptAnswer(d).catch((e) => console.warn('apply answer lỗi', e));
  }

  private onCandidate(from: string, d: SignalCandidate): void {
    const p = this.peers.get(from);
    if (!this.accepts(d) || !p || p.gen !== d.gen) return;
    void p.acceptCandidate(d);
  }

  /** Bỏ tin của kết nối khác (Go Live sau này dùng data.pc khác) và tin khi không ở trong kênh. */
  private accepts(d: { pc?: string }): boolean {
    return !!this.channelId() && (d.pc === undefined || d.pc === VOICE_PC);
  }

  private sendState(): void {
    this.signaling.send({ type: 'voice-state', muted: this.controls.micMuted(), deafened: this.controls.deafened() });
  }

  // ---------- Đo: vòng sáng nói + ping ----------

  /**
   * Hai vòng này chỉ vẽ UI (vòng sáng, ping) nên tạm dừng khi tab ẩn. KHÔNG ảnh hưởng âm thanh: cổng mic nằm
   * trong AudioWorklet (MicEngine), còn âm thanh nhận đi thẳng qua WebRTC → Web Audio.
   */
  private startLoops(): void {
    if (!this.visListener) {
      this.visListener = () => (document.hidden ? this.stopTimers() : this.startTimers());
      document.addEventListener('visibilitychange', this.visListener);
    }
    if (!document.hidden) this.startTimers();
  }

  private startTimers(): void {
    if (!this.speakTimer) this.speakTimer = setInterval(() => this.pollSpeaking(), SPEAK_POLL_MS);
    if (!this.pingTimer) {
      this.pingTimer = setInterval(() => void this.pollPing(), PING_POLL_MS);
      void this.pollPing(); // tab vừa hiện lại: cập nhật ngay, khỏi đợi 2 s
    }
  }

  private stopTimers(): void {
    clearInterval(this.speakTimer);
    clearInterval(this.pingTimer);
    this.speakTimer = this.pingTimer = undefined;
  }

  private pollSpeaking(): void {
    const now = performance.now();
    const next = new Set<string>();
    const me = this.auth.user();
    if (me && this.mic?.speaking()) next.add(me);
    this.transmitting.set(this.mic?.transmitting() ?? false);
    for (const [user, peer] of this.peers) {
      const level = peer.remoteLevel();
      if (level != null && level > REMOTE_SPEAK_LEVEL) this.lastSpoke.set(user, now);
      if (now - (this.lastSpoke.get(user) ?? -Infinity) < SPEAK_HOLD_MS) next.add(user);
    }
    const cur = this.speaking();
    if (next.size !== cur.size || [...next].some((u) => !cur.has(u))) this.speaking.set(next);
  }

  private async pollPing(): Promise<void> {
    const rtts = await Promise.all([...this.peers.values()].filter((p) => p.status === 'connected').map((p) => p.rttMs().catch(() => null)));
    const ok = rtts.filter((x): x is number => x != null);
    this.pingMs.set(ok.length ? Math.round(ok.reduce((a, b) => a + b, 0) / ok.length) : null);
  }
}
