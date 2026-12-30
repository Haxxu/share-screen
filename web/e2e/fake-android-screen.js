/*
 * AndroidScreen GIẢ cho test (docs/ANDROID.md, hợp đồng bridge). KHÔNG nằm trong bản build: chỉ tiêm vào trang
 * bằng Page.addScriptToEvaluateOnNewDocument (hoặc dán vào DevTools trước khi app khởi động).
 * Dùng RTCPeerConnection thật + luồng từ canvas, nên kiểm được cả đường trang ↔ người xem.
 *
 * Điều khiển qua window.__fake:
 *   opts.noHello / opts.deny / opts.startDelayMs
 *   log            mọi lệnh trang đã gửi (cũng chép vào localStorage 'fakeAndroidLog' để xem qua lần tải lại)
 *   stop(reason)   hệ thống/người dùng dừng quay từ phía app
 *   rotate()       xoay máy (capture-size)
 */
(() => {
  const opts = Object.assign({ noHello: false, deny: false, startDelayMs: 200 }, window.__fakeOpts || {});
  const listeners = [];
  const peers = new Map();
  let capture = null; // { canvas, stream, timer, width, height, fps }
  let mode = 'detail'; // như app: Chữ → giữ độ phân giải, Game → giữ fps
  const log = [];

  const reply = (msg) => setTimeout(() => listeners.forEach((l) => l({ data: JSON.stringify(msg) })), 5);

  // Màn hình điện thoại 9:19.5, cạnh ngắn = shortSide.
  const sizeOf = (shortSide) => ({ width: shortSide, height: Math.round((shortSide * 19.5) / 9 / 2) * 2 });

  function startCanvas(shortSide, fps) {
    const { width, height } = sizeOf(shortSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    let n = 0;
    const draw = () => {
      n++;
      g.fillStyle = '#123';
      g.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < 120; i++) {
        g.fillStyle = `hsl(${(n * 7 + i * 31) % 360} 70% 55%)`;
        g.fillRect((i * 97 + n * 13) % canvas.width, (i * 211 + n * 29) % canvas.height, 90, 60);
      }
      g.fillStyle = '#fff';
      g.font = '48px monospace';
      g.fillText('fake phone ' + n, 20, 80);
    };
    draw();
    const timer = setInterval(draw, 1000 / Math.min(fps, 30));
    capture = { canvas, stream: canvas.captureStream(fps), timer, width, height, fps };
  }

  function endCapture() {
    if (!capture) return;
    clearInterval(capture.timer);
    capture.stream.getTracks().forEach((t) => t.stop());
    capture = null;
    for (const id of [...peers.keys()]) closePeer(id);
  }

  function closePeer(id) {
    peers.get(id)?.pc.close();
    peers.delete(id);
  }

  async function applyLimits(peer) {
    const sender = peer.pc.getSenders()[0];
    if (!sender || peer.pc.signalingState === 'closed') return;
    const p = sender.getParameters();
    if (!p.encodings?.length) return;
    const l = peer.limits;
    Object.assign(p.encodings[0], { maxBitrate: l.maxBitrate, maxFramerate: l.maxFps, scaleResolutionDownBy: l.scaleDownBy, active: l.active });
    p.degradationPreference = mode === 'motion' ? 'maintain-framerate' : 'maintain-resolution';
    await sender.setParameters(p);
  }
  const queueLimits = (peer) => (peer.queue = peer.queue.then(() => applyLimits(peer)).catch((e) => console.error('fake limits', e)));

  async function handle(m) {
    const peer = m.id ? peers.get(m.id) : null;
    switch (m.type) {
      case 'hello':
        if (!opts.noHello) reply({ type: 'hello', v: 1, video: true, audio: false });
        break;
      case 'capture-start':
        mode = m.mode;
        setTimeout(() => {
          if (opts.deny) return reply({ type: 'capture-stopped', reason: 'denied' });
          startCanvas(m.shortSide, m.fps);
          reply({ type: 'capture-started', width: capture.width, height: capture.height, fps: m.fps });
        }, opts.startDelayMs);
        break;
      case 'capture-quality': {
        mode = m.mode;
        if (!capture) break;
        const { width, height } = sizeOf(m.shortSide);
        Object.assign(capture.canvas, { width, height });
        Object.assign(capture, { width, height, fps: m.fps });
        reply({ type: 'capture-size', width, height });
        break;
      }
      case 'capture-stop':
        if (capture) {
          endCapture();
          reply({ type: 'capture-stopped', reason: 'user' });
        }
        break;
      case 'peer-open': {
        if (!capture) return reply({ type: 'peer-error', id: m.id, op: 'open' });
        const pc = new RTCPeerConnection({ iceServers: m.iceServers });
        const p = { pc, limits: m.limits, codec: m.codec, queue: Promise.resolve(), pending: [] };
        peers.set(m.id, p);
        pc.onicecandidate = (e) => e.candidate && reply({ type: 'peer-candidate', id: m.id, candidate: e.candidate.toJSON() });
        const state = () => peers.get(m.id) === p && reply({ type: 'peer-state', id: m.id, connection: pc.connectionState, signaling: pc.signalingState });
        pc.onconnectionstatechange = state;
        pc.onsignalingstatechange = state;
        const track = capture.stream.getVideoTracks()[0];
        const t = pc.addTransceiver(track, { direction: 'sendonly', streams: [capture.stream] });
        const all = RTCRtpSender.getCapabilities('video').codecs;
        if (m.codec !== 'auto') t.setCodecPreferences([...all.filter((c) => c.mimeType === 'video/' + m.codec), ...all.filter((c) => c.mimeType !== 'video/' + m.codec)]);
        break;
      }
      case 'peer-offer':
        if (!peer) break;
        if (m.iceRestart) peer.pc.restartIce();
        await peer.pc.setLocalDescription();
        reply({ type: 'peer-offer', id: m.id, sdp: peer.pc.localDescription.sdp });
        break;
      case 'peer-answer':
        if (!peer) break;
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
        await queueLimits(peer);
        break;
      case 'peer-candidate':
        if (peer) await peer.pc.addIceCandidate(m.candidate).catch((e) => console.error('fake candidate', e));
        break;
      case 'peer-limits':
        if (!peer) break;
        peer.limits = m.limits;
        await queueLimits(peer);
        break;
      case 'peer-stats': {
        if (!peer) break;
        const report = await peer.pc.getStats();
        let out = {};
        let rtt = null;
        report.forEach((s) => {
          if (s.type === 'outbound-rtp' && s.kind === 'video') out = s;
          if (s.type === 'remote-inbound-rtp' && s.roundTripTime != null) rtt = Math.round(s.roundTripTime * 1000);
        });
        reply({ type: 'peer-stats', id: m.id, width: out.frameWidth ?? null, height: out.frameHeight ?? null, fps: out.framesPerSecond ?? null,
          bytesSent: out.bytesSent ?? 0, codec: report.get(out.codecId)?.mimeType ?? null, encoder: out.encoderImplementation ?? 'fake',
          rttMs: rtt, limitation: out.qualityLimitationReason ?? 'none' });
        break;
      }
      case 'peer-close':
        closePeer(m.id);
        break;
    }
  }

  window.AndroidScreen = {
    postMessage(data) {
      const m = JSON.parse(data);
      log.push(m);
      const seen = JSON.parse(localStorage.getItem('fakeAndroidLog') || '[]');
      seen.push(m.type);
      localStorage.setItem('fakeAndroidLog', JSON.stringify(seen.slice(-200)));
      void handle(m);
    },
    addEventListener(type, listener) {
      if (type === 'message') listeners.push(listener);
    },
  };

  window.__fake = {
    opts,
    log,
    peers,
    get capturing() {
      return !!capture;
    },
    stop(reason = 'system') {
      endCapture();
      reply({ type: 'capture-stopped', reason });
    },
    rotate() {
      const { width, height } = capture;
      Object.assign(capture.canvas, { width: height, height: width });
      Object.assign(capture, { width: height, height: width });
      reply({ type: 'capture-size', width: height, height: width });
    },
  };
})();
