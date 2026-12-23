package dev.screenshare.android

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * Đường ra âm thanh trong lúc gọi (AD8): mặc định loa ngoài, có tai nghe thì dùng tai nghe, nút trên thông báo đổi qua lại.
 * Chỉ sống trong CallService: start() khi vào cuộc gọi, stop() trả lại mọi thứ như cũ.
 */
class CallAudio(context: Context, private val onChanged: () -> Unit) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var previousMode = AudioManager.MODE_NORMAL
    private var previousSpeakerphone = false
    private var started = false

    var speaker = true
        private set

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            if (added.any { it.isSink && it.isHeadphones() }) route(false)
        }

        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            if (removed.any { it.isSink && it.isHeadphones() }) route(!outputs().any { it.isHeadphones() })
        }
    }

    fun start() {
        if (started) return
        started = true
        previousMode = audio.mode
        @Suppress("DEPRECATION")
        previousSpeakerphone = audio.isSpeakerphoneOn
        route(!outputs().any { it.isHeadphones() })
        audio.registerAudioDeviceCallback(devices, handler)
    }

    fun toggle() = route(!speaker)

    fun stop() {
        if (!started) return
        started = false
        audio.unregisterAudioDeviceCallback(devices)
        release()
    }

    private fun outputs() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)

    private fun AudioDeviceInfo.isHeadphones() = type in HEADSETS || type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP

    /** Thôi ép đường ra: trả quyền chọn lại cho hệ thống. */
    private fun release() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            audio.clearCommunicationDevice()
        } else {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = previousSpeakerphone
        }
        audio.mode = previousMode
    }

    private fun route(useSpeaker: Boolean) {
        // Tai nghe chỉ có A2DP (không mic/SCO) không chọn được làm "communication device": ép gì cũng đẩy tiếng ra
        // khỏi tai nghe. Để nguyên hệ thống tự định tuyến.
        val connected = outputs()
        if (!useSpeaker && connected.none { it.type in HEADSETS } && connected.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }) {
            release()
            speaker = false
            onChanged()
            return
        }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val available = audio.availableCommunicationDevices
            val target = if (useSpeaker) {
                available.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            } else {
                available.firstOrNull { it.type in HEADSETS } ?: available.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            }
            // Máy không có đường ra đó (vd không có loa trong): giữ nguyên, nút không được báo sai.
            if (target == null) return
            // Hệ thống có thể từ chối (thiết bị vừa rút): chỉ ghi log, không làm hỏng cuộc gọi.
            try {
                if (!audio.setCommunicationDevice(target)) Log.w(TAG, "setCommunicationDevice refused: ${target.type}")
            } catch (e: IllegalArgumentException) {
                Log.w(TAG, "setCommunicationDevice failed", e)
            }
        } else {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = useSpeaker
        }
        speaker = useSpeaker
        onChanged()
    }

    private companion object {
        const val TAG = "CallAudio"

        /** Tai nghe dùng được cho đàm thoại. Hằng số int nhúng lúc compile nên TYPE_BLE_HEADSET (API 31) an toàn trên máy cũ. */
        @Suppress("InlinedApi")
        val HEADSETS = setOf(
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
        )
    }
}
