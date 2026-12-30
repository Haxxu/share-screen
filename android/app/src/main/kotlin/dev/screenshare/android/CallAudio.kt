package dev.screenshare.android

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thi hành đường âm thanh (AD19-AD22; quyết định ở [RoutePolicy]). Một đối tượng cho cả process: ngoài cuộc gọi chỉ
 * đọc thiết bị để trang biết có đường nào; giữa start() và stop() mới đụng vào mode/thiết bị đàm thoại.
 *
 * WebView (Chromium) cũng đặt mode và thiết bị đàm thoại mỗi lần mở/đóng mic, trong CÙNG process. Vì vậy ở đây không
 * "đặt một lần" mà đối chiếu lại: khi mic mở/đóng, khi thiết bị đổi, và mỗi giây. Yêu cầu sau cùng thắng.
 */
class CallAudio private constructor(private val context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private val policy = RoutePolicy(Route.of(Prefs.route(context)) ?: Route.AUTO)

    private var inCall = false
    private var previousMode = AudioManager.MODE_NORMAL
    private var previousSpeakerphone = false

    /** API < 31: đã gọi startBluetoothSco (đếm tham chiếu nên chỉ gọi một lần). */
    private var scoStarted = false
    private var scoBroadcast = false
    private var sco = Sco.OFF
    private var lastState = ""

    /** Trang (MainActivity) nhận trạng thái mới; luồng âm lượng cho nút volume. */
    var onState: ((String) -> Unit)? = null
    var onVolumeStream: ((Int) -> Unit)? = null

    /** CallService cập nhật nhãn nút trên thông báo. */
    var onChanged: (() -> Unit)? = null

    var toggleTarget = Route.SPEAKER
        private set

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = devicesChanged()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = devicesChanged()
    }

    private val recordings = object : AudioManager.AudioRecordingCallback() {
        override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) = update(force = true)
    }

    private val playbacks = object : AudioManager.AudioPlaybackCallback() {
        override fun onPlaybackConfigChanged(configs: MutableList<AudioPlaybackConfiguration>) = update()
    }

    private val scoState = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val connected = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1) == AudioManager.SCO_AUDIO_STATE_CONNECTED
            // Đang thông mà bị cắt: bỏ yêu cầu cũ để lần đối chiếu sau xin lại (có hạn giờ trong policy).
            if (scoBroadcast && !connected && sco == Sco.ON) releaseDevice()
            scoBroadcast = connected
            update()
        }
    }

    /** API 31+; kiểu Any để lớp này nạp được trên máy cũ. */
    private var communicationListener: Any? = null

    private val tick = object : Runnable {
        override fun run() {
            update()
            handler.postDelayed(this, TICK_MS)
        }
    }

    init {
        policy.onPorts(ports())
        audio.registerAudioDeviceCallback(devices, handler)
    }

    fun start() {
        if (inCall) return
        inCall = true
        previousMode = audio.mode
        @Suppress("DEPRECATION")
        previousSpeakerphone = audio.isSpeakerphoneOn
        audio.registerAudioRecordingCallback(recordings, handler)
        audio.registerAudioPlaybackCallback(playbacks, handler)
        ContextCompat.registerReceiver(
            context, scoState, IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED), ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val listener = AudioManager.OnCommunicationDeviceChangedListener { update() }
            audio.addOnCommunicationDeviceChangedListener(context.mainExecutor, listener)
            communicationListener = listener
        }
        policy.onPorts(ports())
        update(force = true)
        handler.postDelayed(tick, TICK_MS)
    }

    fun stop() {
        if (!inCall) return
        inCall = false
        handler.removeCallbacks(tick)
        audio.unregisterAudioRecordingCallback(recordings)
        audio.unregisterAudioPlaybackCallback(playbacks)
        context.unregisterReceiver(scoState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (communicationListener as? AudioManager.OnCommunicationDeviceChangedListener)?.let { audio.removeOnCommunicationDeviceChangedListener(it) }
            communicationListener = null
        }
        releaseDevice()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = previousSpeakerphone
        }
        audio.mode = previousMode
        scoBroadcast = false
        sco = policy.sco(wanted = false, connected = false, nowMs = 0)
        onVolumeStream?.invoke(AudioManager.USE_DEFAULT_STREAM_TYPE)
        publish()
    }

    fun select(route: Route) {
        policy.select(route)
        Prefs.saveRoute(context, route.id)
        update(force = true)
    }

    fun toggle() {
        policy.toggle()
        Prefs.saveRoute(context, policy.choice.id)
        update(force = true)
    }

    private fun devicesChanged() {
        policy.onPorts(ports())
        update(force = true)
    }

    private fun phoneCall() = audio.mode != AudioManager.MODE_NORMAL && audio.mode != AudioManager.MODE_IN_COMMUNICATION

    /**
     * Đối chiếu máy với quyết định hiện tại. [force]: vừa có sự kiện khiến WebView có thể đã đặt thiết bị khác, nên
     * bỏ yêu cầu cũ kể cả khi nhìn chưa thấy lệch.
     */
    private fun update(force: Boolean = false) {
        if (inCall && !phoneCall()) {
            val plan = policy.decide()
            apply(plan, force)
            val before = sco
            sco = policy.sco(plan.wantsSco, scoConnected(), SystemClock.elapsedRealtime())
            // Hết hạn chờ SCO: quyết định đổi ngay, thi hành luôn.
            if (sco == Sco.FAILED && before != Sco.FAILED) apply(policy.decide(), true)
        } else {
            // Đang có cuộc gọi điện thoại: không đụng gì; xong cuộc thì tick đặt lại.
            sco = policy.sco(wanted = false, connected = false, nowMs = 0)
        }
        val plan = policy.decide()
        if (inCall) onVolumeStream?.invoke(volumeStream(plan))
        val target = policy.toggleTarget()
        if (target != toggleTarget) {
            toggleTarget = target
            onChanged?.invoke()
        }
        publish()
    }

    private fun apply(plan: Decision, force: Boolean) {
        val mode = if (plan.communication) AudioManager.MODE_IN_COMMUNICATION else AudioManager.MODE_NORMAL
        if (force || audio.mode != mode) audio.mode = mode
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) applyDevice(plan, force) else applyLegacy(plan)
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "route failed", e) // thiết bị vừa rút: giữ cuộc gọi, lần đối chiếu sau sửa
        }
    }

    @SuppressLint("NewApi")
    private fun applyDevice(plan: Decision, force: Boolean) {
        val current = audio.communicationDevice?.let { portType(it.type) }
        val wanted = plan.device
        if (wanted == null) {
            if (force || current == PortType.BT_SCO || current == PortType.BLE_HEADSET) audio.clearCommunicationDevice()
            return
        }
        if (current == wanted) return
        val candidates = audio.availableCommunicationDevices.filter { matches(wanted, portType(it.type)) }
        val target = candidates.firstOrNull { it.productName.toString() == plan.headset?.name } ?: candidates.firstOrNull()
        if (target == null || !audio.setCommunicationDevice(target)) Log.w(TAG, "communication device unavailable: $wanted")
    }

    @Suppress("DEPRECATION")
    private fun applyLegacy(plan: Decision) {
        if (plan.wantsSco != scoStarted) {
            if (plan.wantsSco) audio.startBluetoothSco() else audio.stopBluetoothSco()
            audio.isBluetoothScoOn = plan.wantsSco
            scoStarted = plan.wantsSco
        }
        val speaker = plan.device == PortType.SPEAKER
        if (audio.isSpeakerphoneOn != speaker) audio.isSpeakerphoneOn = speaker
    }

    private fun releaseDevice() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audio.clearCommunicationDevice()
        } else if (scoStarted) {
            @Suppress("DEPRECATION")
            audio.stopBluetoothSco()
            @Suppress("DEPRECATION")
            audio.isBluetoothScoOn = false
            scoStarted = false
        }
    }

    private fun matches(wanted: PortType, actual: PortType) =
        wanted == actual || (wanted == PortType.USB_HEADSET && actual == PortType.USB_DEVICE)

    private fun scoConnected() = scoBroadcast || audio.activeRecordingConfigurations.any { it.audioDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }

    /** Nút âm lượng phải chỉnh đúng luồng đang phát; không có gì đang phát thì theo mode. */
    private fun volumeStream(plan: Decision): Int {
        val usages = audio.activePlaybackConfigurations.map { it.audioAttributes.usage }
        return when {
            !plan.communication -> AudioManager.STREAM_MUSIC
            AudioAttributes.USAGE_VOICE_COMMUNICATION in usages -> AudioManager.STREAM_VOICE_CALL
            AudioAttributes.USAGE_MEDIA in usages -> AudioManager.STREAM_MUSIC
            else -> AudioManager.STREAM_VOICE_CALL
        }
    }

    private fun ports(): List<Port> = (audio.getDevices(AudioManager.GET_DEVICES_INPUTS) + audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)).map {
        // Thiết bị gắn trong máy trả tên model điện thoại: không phải tên tai nghe.
        val name = it.productName?.toString().orEmpty()
        Port(portType(it.type), it.isSink, if (name == Build.MODEL) "" else name.take(80))
    }

    /** Hằng số int nhúng lúc compile nên các loại của API mới an toàn trên máy cũ. */
    @SuppressLint("InlinedApi")
    private fun portType(type: Int) = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> PortType.SPEAKER
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> PortType.EARPIECE
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> PortType.MIC
        AudioDeviceInfo.TYPE_WIRED_HEADSET -> PortType.WIRED_HEADSET
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> PortType.WIRED_HEADPHONES
        AudioDeviceInfo.TYPE_USB_HEADSET -> PortType.USB_HEADSET
        AudioDeviceInfo.TYPE_USB_DEVICE -> PortType.USB_DEVICE
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> PortType.BT_SCO
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> PortType.BT_A2DP
        AudioDeviceInfo.TYPE_BLE_HEADSET -> PortType.BLE_HEADSET
        AudioDeviceInfo.TYPE_BLE_SPEAKER -> PortType.BLE_SPEAKER
        else -> PortType.OTHER
    }

    // ---------- Trạng thái gửi trang ----------

    fun stateJson(): String {
        val d = policy.decide()
        val routes = JSONArray()
        d.options.forEach { o ->
            val route = JSONObject().put("id", o.route.id).put("available", o.available)
            if (o.why != null) route.put("why", o.why)
            val name = d.headset?.name.orEmpty()
            if (name.isNotEmpty() && (o.route == Route.HEADSET || o.route == Route.HEADSET_PHONE_MIC)) route.put("device", name)
            routes.put(route)
        }
        val state = JSONObject()
            .put("type", "state")
            .put("selected", policy.choice.id)
            .put("active", d.active.id)
            .put("routes", routes)
            .put("sco", sco.id)
            .put("aec", d.aec.id)
            .put("mic", d.mic)
        val reason = if (inCall && phoneCall()) "phone-call" else d.reason
        if (reason != null) state.put("reason", reason)
        return state.put("diag", diagnostics(d)).toString()
    }

    /** Để đọc lỗi Bluetooth trên máy thật. Không có dữ liệu cá nhân ngoài tên tai nghe. */
    private fun diagnostics(d: Decision): JSONObject {
        val communication = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audio.communicationDevice?.let { portType(it.type).name } ?: "none"
        } else {
            @Suppress("DEPRECATION")
            "speakerphone=${audio.isSpeakerphoneOn} sco=${audio.isBluetoothScoOn}"
        }
        val recording = audio.activeRecordingConfigurations.joinToString("; ") { c ->
            val device = c.audioDevice?.let { portType(it.type).name } ?: "?"
            val source = if (c.clientAudioSource == MediaRecorder.AudioSource.VOICE_COMMUNICATION) "voice" else c.clientAudioSource.toString()
            val silenced = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) " silenced=${c.isClientSilenced}" else ""
            "device=$device source=$source ${c.clientFormat.sampleRate}Hz$silenced"
        }
        return JSONObject()
            .put("android", Build.VERSION.SDK_INT)
            .put("inCall", inCall)
            .put("headset", d.headset?.let { "${it.kind} mic=${it.hasMic} hifi=${it.hiFi} ${it.name}".trim() } ?: "none")
            .put("mode", audio.mode)
            .put("communicationDevice", communication)
            .put("recording", recording.ifEmpty { "none" })
            .put("playbackUsage", audio.activePlaybackConfigurations.map { it.audioAttributes.usage }.sorted().joinToString(","))
            .put("outputSampleRate", audio.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE) ?: "?")
    }

    private fun publish() {
        val state = stateJson()
        if (state == lastState) return
        lastState = state
        onState?.invoke(state)
    }

    companion object {
        private const val TAG = "CallAudio"
        private const val TICK_MS = 1_000L

        @SuppressLint("StaticFieldLeak") // giữ applicationContext
        private var instance: CallAudio? = null

        /** Chỉ gọi trên main thread. */
        fun get(context: Context) = instance ?: CallAudio(context.applicationContext).also { instance = it }
    }
}
