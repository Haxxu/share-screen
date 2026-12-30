package dev.screenshare.android

import android.content.Context
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import org.json.JSONObject
import org.webrtc.CapturerObserver
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RTCStatsReport
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoFrame
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import kotlin.math.roundToInt

/**
 * libwebrtc chỉ được nạp khi lần đầu đụng tới object này (lần đầu bấm live): mở app và gọi voice không tốn gì.
 * Một factory dùng suốt đời process, không dispose: dựng/huỷ lặp lại là chỗ dễ crash native nhất.
 */
private class Libs private constructor(context: Context) {
    val egl: EglBase = EglBase.create()
    val factory: PeerConnectionFactory

    init {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions(),
        )
        // Encoder phần cứng trước, không có thì encoder phần mềm của libwebrtc.
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, false))
            .createPeerConnectionFactory()
    }

    companion object {
        private var instance: Libs? = null

        /** Chỉ gọi trên thread của ScreenRtc. */
        fun get(context: Context) = instance ?: Libs(context.applicationContext).also { instance = it }
    }
}

/**
 * Một lần live: MediaProjection → VideoSource → mỗi người xem một PeerConnection sendonly (AD14). Không có track âm thanh,
 * nên libwebrtc không mở mic, không đổi audio mode, không xin audio focus: cuộc gọi voice vẫn là của WebView.
 *
 * Mọi hàm public đều đẩy sang một thread riêng; mọi lời gọi libwebrtc nằm trên thread đó.
 * [events] được gọi từ thread đó, người nhận tự chuyển về main.
 */
class ScreenRtc(
    context: Context,
    private val projection: MediaProjection,
    private var quality: Quality,
    private var displayWidth: Int,
    private var displayHeight: Int,
    private val densityDpi: Int,
    private val events: Events,
) {
    interface Events {
        fun onSend(message: JSONObject)

        /** Hệ thống dừng chụp ("system") hoặc native hỏng ("error"). */
        fun onEnded(reason: String)
    }

    private class Peer(val id: String, var limits: Limits) {
        lateinit var pc: PeerConnection
        lateinit var sender: RtpSender
        lateinit var source: VideoSource
        lateinit var track: VideoTrack
        val earlyCandidates = mutableListOf<IceCandidate>()
    }

    private val appContext = context.applicationContext
    private val handler = thread

    // Chỉ đụng trên thread của handler.
    private var released = false
    private var libs: Libs? = null
    private var helper: SurfaceTextureHelper? = null
    private var surface: Surface? = null
    private var display: VirtualDisplay? = null
    private var size = CaptureMath.Size(0, 0)
    /** Android 14+: hệ thống báo đúng kích thước nội dung đang chụp; khi đã có thì bỏ qua số đo màn hình. */
    private var contentSizeKnown = false
    private val peers = LinkedHashMap<String, Peer>()
    /**
     * Mỗi người xem một VideoSource riêng, cùng ăn frame từ một lần chụp. Dùng chung một source thì libwebrtc lấy
     * trần fps THẤP NHẤT của mọi encoder cho cả source: một người xem bằng điện thoại kéo cả nhóm xuống (trái AD10).
     * Vừa đụng trên thread của handler (thêm/bớt) vừa trên thread chụp (đẩy frame): luôn khoá chính nó.
     */
    private val outputs = ArrayList<CapturerObserver>()

    // Chỉ đụng trên thread của SurfaceTextureHelper.
    private val pacer = FramePacer(quality.fps)
    private var lastSentNs = 0L
    private var haveFrame = false

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            if (!released) events.onEnded("system")
        }

        override fun onCapturedContentResize(width: Int, height: Int) {
            if (released || width <= 0 || height <= 0) return
            contentSizeKnown = true
            resize(width, height)
        }
    }

    /**
     * Màn hình đứng yên thì VirtualDisplay không đẩy frame nào: người xem mới (hoặc vừa resume) sẽ thấy đen.
     * Nên lâu không có frame thì phát lại frame cuối.
     */
    private val repeater = object : Runnable {
        override fun run() {
            val h = helper ?: return
            if (haveFrame && System.nanoTime() - lastSentNs >= REPEAT_AFTER_NS) h.forceFrame()
            h.handler.postDelayed(this, REPEAT_CHECK_MS)
        }
    }

    fun start() = run("start") {
        val l = Libs.get(appContext).also { libs = it }
        size = CaptureMath.size(displayWidth, displayHeight, quality.shortSide)
        val h = SurfaceTextureHelper.create("screen-capture", l.egl.eglBaseContext)
            ?: throw IllegalStateException("no capture thread")
        helper = h

        h.setTextureSize(size.width, size.height)
        val output = Surface(h.surfaceTexture).also { surface = it }
        // Android 14+: phải đăng ký callback TRƯỚC createVirtualDisplay, và mỗi projection chỉ được tạo một lần.
        projection.registerCallback(projectionCallback, handler)
        display = projection.createVirtualDisplay(
            "screen-share", size.width, size.height, densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, output, null, handler,
        )
        h.startListening { frame ->
            val now = System.nanoTime()
            haveFrame = true
            if (pacer.accept(now)) {
                lastSentNs = now
                // Tự đóng dấu thời gian: frame phát lại mang dấu cũ sẽ bị encoder vứt.
                val stamped = VideoFrame(frame.buffer, frame.rotation, now)
                synchronized(outputs) { outputs.forEach { it.onFrameCaptured(stamped) } }
            }
        }
        h.handler.post(repeater)
        send("capture-started") { put("width", size.width).put("height", size.height).put("fps", quality.fps) }
    }

    /** [announceStarted]: trang gọi capture-start lần nữa khi đang chụp. */
    fun setQuality(next: Quality, announceStarted: Boolean) = run("capture-quality") {
        quality = next
        peers.values.forEach { it.source.setIsScreencast(!next.motion) }
        helper?.let { it.handler.post { pacer.fps = next.fps } }
        peers.values.forEach { applyLimits(it) }
        applySize()
        // capture-quality luôn được trả lời bằng capture-size, kể cả khi cỡ không đổi.
        if (announceStarted) {
            send("capture-started") { put("width", size.width).put("height", size.height).put("fps", next.fps) }
        } else {
            sendSize()
        }
    }

    /** Xoay, gập/mở, đổi độ phân giải (đường cho Android < 14; 14+ dùng onCapturedContentResize). */
    fun onDisplayChanged(width: Int, height: Int) = run("display") {
        if (!contentSizeKnown) resize(width, height)
    }

    private fun resize(width: Int, height: Int) {
        displayWidth = width
        displayHeight = height
        if (applySize()) sendSize()
    }

    /** Đổi cỡ trên VirtualDisplay đang có: tạo cái thứ hai trên cùng projection sẽ ném lỗi từ Android 14. */
    private fun applySize(): Boolean {
        val h = helper ?: return false
        val d = display ?: return false
        val next = CaptureMath.size(displayWidth, displayHeight, quality.shortSide)
        if (next == size) return false
        size = next
        h.setTextureSize(next.width, next.height)
        val old = surface
        val output = Surface(h.surfaceTexture).also { surface = it }
        d.resize(next.width, next.height, densityDpi)
        d.surface = output
        old?.release()
        return true
    }

    private fun sendSize() = send("capture-size") { put("width", size.width).put("height", size.height) }

    // ---------- Peer ----------

    fun open(message: PageMessage.PeerOpen) = run("peer-open", message.id) {
        val l = libs ?: return@run peerError(message.id, "peer-open")
        if (helper == null) return@run peerError(message.id, "peer-open")
        if (message.id in peers) return@run
        // Tối đa 3 người xem, cộng mỗi người một peer thay thế (gen mới mở trước khi gen cũ đóng).
        val watchers = peers.keys.mapTo(HashSet()) { it.substringBefore(':') }
        watchers += message.id.substringBefore(':')
        if (watchers.size > MAX_WATCHERS || peers.size >= MAX_WATCHERS * 2) return@run peerError(message.id, "peer-open")

        val config = PeerConnection.RTCConfiguration(
            message.iceServers.map {
                PeerConnection.IceServer.builder(it.urls).setUsername(it.username).setPassword(it.credential).createIceServer()
            },
        ).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val peer = Peer(message.id, message.limits)
        peer.pc = l.factory.createPeerConnection(config, observer(peer)) ?: return@run peerError(message.id, "peer-open")
        peer.source = l.factory.createVideoSource(!quality.motion)
        peer.track = l.factory.createVideoTrack("screen", peer.source)
        peers[message.id] = peer
        peer.pc.setAudioRecording(false)
        peer.pc.setAudioPlayout(false)
        val transceiver = peer.pc.addTransceiver(
            peer.track,
            RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, listOf("screen")),
        )
        peer.sender = transceiver.sender
        preferCodec(l, transceiver, message.codec)
        // Mặc định WebRTC đoán 300 kbps: màn hình đứng yên thì ước lượng tăng rất chậm, mode "motion" sẽ gửi hình bé
        // tí cả nửa phút. Đoán khởi điểm cao hơn; mạng yếu thì ước lượng vẫn tự hạ xuống ngay.
        peer.pc.setBitrate(null, minOf(START_BITRATE, message.limits.maxBitrate ?: START_BITRATE), null)
        peer.source.capturerObserver.onCapturerStarted(true)
        synchronized(outputs) { outputs.add(peer.source.capturerObserver) }
        applyLimits(peer)
        repeatSoon()
    }

    /** "auto" = H.264 trước nếu máy encode được (thường là phần cứng), không thì để mặc định. */
    private fun preferCodec(l: Libs, transceiver: RtpTransceiver, choice: String) {
        val codecs = l.factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs
        val name = if (choice == "auto") "H264" else choice
        val (preferred, others) = codecs.partition { it.name.equals(name, ignoreCase = true) }
        if (preferred.isEmpty()) return
        transceiver.setCodecPreferences(preferred + others)
    }

    fun offer(id: String, iceRestart: Boolean) = withPeer(id, "peer-offer") { peer ->
        if (iceRestart) peer.pc.restartIce()
        peer.pc.createOffer(
            sdp(peer, "peer-offer") { description ->
                peer.pc.setLocalDescription(
                    sdp(peer, "peer-offer") { send("peer-offer") { put("id", id).put("sdp", description!!.description) } },
                    description,
                )
            },
            MediaConstraints(),
        )
    }

    fun answer(id: String, sdp: String) = withPeer(id, "peer-answer") { peer ->
        peer.pc.setRemoteDescription(
            sdp(peer, "peer-answer") {
                peer.earlyCandidates.forEach { peer.pc.addIceCandidate(it) }
                peer.earlyCandidates.clear()
                applyLimits(peer)
            },
            SessionDescription(SessionDescription.Type.ANSWER, sdp),
        )
    }

    fun addCandidate(id: String, spec: CandidateSpec) = withPeer(id, "peer-candidate") { peer ->
        val candidate = IceCandidate(spec.sdpMid, spec.sdpMLineIndex, spec.candidate)
        // Candidate có thể tới trước answer.
        if (peer.pc.remoteDescription == null) {
            if (peer.earlyCandidates.size < MAX_EARLY_CANDIDATES) peer.earlyCandidates += candidate
        } else if (!peer.pc.addIceCandidate(candidate)) {
            peerError(id, "peer-candidate")
        }
    }

    fun limits(id: String, limits: Limits) = withPeer(id, "peer-limits") { peer ->
        peer.limits = limits
        applyLimits(peer)
    }

    /** Gắn cho đúng một người xem: trần của người này không đụng người khác (AD10). */
    private fun applyLimits(peer: Peer) {
        val parameters = peer.sender.parameters
        val encoding = parameters.encodings.firstOrNull() ?: return
        encoding.maxBitrateBps = peer.limits.maxBitrate
        encoding.maxFramerate = peer.limits.maxFps ?: quality.fps
        encoding.scaleResolutionDownBy = peer.limits.scaleDownBy
        encoding.active = peer.limits.active
        parameters.degradationPreference = if (quality.motion) {
            RtpParameters.DegradationPreference.MAINTAIN_FRAMERATE
        } else {
            RtpParameters.DegradationPreference.MAINTAIN_RESOLUTION
        }
        if (!peer.sender.setParameters(parameters)) peerError(peer.id, "peer-limits")
    }

    fun stats(id: String) = withPeer(id, "peer-stats") { peer ->
        peer.pc.getStats { report -> handler.post { if (!released && peers[id] === peer) sendStats(id, report) } }
    }

    private fun sendStats(id: String, report: RTCStatsReport) {
        val all = report.statsMap.values
        val out = all.firstOrNull { it.type == "outbound-rtp" && it.members["kind"] == "video" }?.members
        val codec = (out?.get("codecId") as? String)?.let { report.statsMap[it]?.members?.get("mimeType") as? String }
        val rtt = all.firstOrNull { it.type == "remote-inbound-rtp" }?.members?.get("roundTripTime") as? Number
            ?: all.firstOrNull { it.type == "candidate-pair" && it.members["nominated"] == true }
                ?.members?.get("currentRoundTripTime") as? Number
        // Chưa biết thì null, giống getStats phía web.
        fun value(v: Any?) = v ?: JSONObject.NULL
        send("peer-stats") {
            put("id", id)
            put("width", value(out?.get("frameWidth")))
            put("height", value(out?.get("frameHeight")))
            put("fps", value(out?.get("framesPerSecond")))
            put("bytesSent", (out?.get("bytesSent") as? Number)?.toLong() ?: 0L)
            put("codec", value(codec?.removePrefix("video/")))
            put("encoder", value(out?.get("encoderImplementation")))
            put("rttMs", value(rtt?.let { (it.toDouble() * 1000).roundToInt() }))
            put("limitation", value(out?.get("qualityLimitationReason")))
        }
    }

    fun close(id: String) = run("peer-close", id) {
        peers.remove(id)?.let { dispose(it) }
    }

    /** Người xem mới: đẩy ngay frame cuối, không đợi màn hình đổi. */
    private fun repeatSoon() {
        helper?.let { h -> h.handler.post { if (haveFrame) h.forceFrame() } }
    }

    /** Thôi đẩy frame TRƯỚC, rồi mới huỷ peer → track → source. */
    private fun dispose(peer: Peer) {
        synchronized(outputs) { outputs.remove(peer.source.capturerObserver) }
        quietly { peer.pc.dispose() }
        quietly { peer.source.capturerObserver.onCapturerStopped() }
        quietly { peer.track.dispose() }
        quietly { peer.source.dispose() }
    }

    private fun observer(peer: Peer) = object : PeerConnection.Observer {
        /** Callback chạy trên signaling thread của libwebrtc: chuyển về thread của mình, bỏ qua peer đã đóng. */
        private fun later(block: () -> Unit) {
            handler.post { if (!released && peers[peer.id] === peer) block() }
        }

        private fun sendState() = later {
            send("peer-state") {
                put("id", peer.id)
                put("connection", peer.pc.connectionState().name.lowercase())
                put("signaling", peer.pc.signalingState().name.lowercase().replace('_', '-'))
            }
        }

        override fun onIceCandidate(candidate: IceCandidate) = later {
            send("peer-candidate") {
                put("id", peer.id)
                put(
                    "candidate",
                    JSONObject().put("candidate", candidate.sdp).put("sdpMid", candidate.sdpMid)
                        .put("sdpMLineIndex", candidate.sdpMLineIndex),
                )
            }
        }

        override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) = sendState()
        override fun onSignalingChange(state: PeerConnection.SignalingState) = sendState()
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
        override fun onAddStream(stream: MediaStream) {}
        override fun onRemoveStream(stream: MediaStream) {}
        override fun onDataChannel(channel: org.webrtc.DataChannel) {}
        override fun onRenegotiationNeeded() {}
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) {}
    }

    private fun sdp(peer: Peer, op: String, onSuccess: (SessionDescription?) -> Unit) = object : SdpObserver {
        private fun done(description: SessionDescription?) {
            handler.post {
                if (released || peers[peer.id] !== peer) return@post
                try {
                    onSuccess(description)
                } catch (e: RuntimeException) {
                    Log.w(TAG, "$op failed", e)
                    peerError(peer.id, op)
                }
            }
        }

        private fun failed(error: String) {
            Log.w(TAG, "$op failed: $error")
            handler.post { if (!released && peers[peer.id] === peer) peerError(peer.id, op) }
        }

        override fun onCreateSuccess(description: SessionDescription) = done(description)
        override fun onSetSuccess() = done(null)
        override fun onCreateFailure(error: String) = failed(error)
        override fun onSetFailure(error: String) = failed(error)
    }

    // ---------- Dọn ----------

    /** Thứ tự quan trọng: peer → nguồn frame → track/source → thread GL. Gọi nhiều lần cũng được. */
    fun release() {
        handler.post {
            if (released) return@post
            released = true
            val h = helper
            h?.handler?.removeCallbacks(repeater)
            peers.values.forEach { dispose(it) }
            peers.clear()
            quietly { display?.release() }
            quietly { projection.unregisterCallback(projectionCallback) }
            quietly { projection.stop() }
            quietly { h?.stopListening() }
            quietly { surface?.release() }
            quietly {
                h?.handler?.removeCallbacks(repeater)
                h?.dispose()
            }
            display = null
            surface = null
            helper = null
        }
    }

    private fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (e: RuntimeException) {
            Log.w(TAG, "release", e)
        }
    }

    /** Lỗi của một lệnh không được làm chết app: lỗi peer báo cho trang, lỗi chụp thì kết thúc lần live. */
    private fun run(op: String, peerId: String? = null, block: () -> Unit) {
        handler.post {
            if (released) return@post
            try {
                block()
            } catch (e: RuntimeException) {
                Log.w(TAG, "$op failed", e)
                if (peerId != null) peerError(peerId, op) else events.onEnded("error")
            } catch (e: UnsatisfiedLinkError) {
                Log.e(TAG, "libwebrtc not loadable", e)
                events.onEnded("error")
            }
        }
    }

    private fun withPeer(id: String, op: String, block: (Peer) -> Unit) = run(op, id) { peers[id]?.let(block) }

    private fun peerError(id: String, op: String) = send("peer-error") { put("id", id).put("op", op) }

    private fun send(type: String, fill: JSONObject.() -> Unit) = events.onSend(JSONObject().put("type", type).apply(fill))

    private companion object {
        const val TAG = "ScreenRtc"
        const val MAX_WATCHERS = 3
        const val MAX_EARLY_CANDIDATES = 64
        const val START_BITRATE = 2_000_000
        const val REPEAT_CHECK_MS = 100L
        const val REPEAT_AFTER_NS = 250_000_000L

        val thread by lazy { Handler(HandlerThread("screen-share").apply { start() }.looper) }
    }
}
