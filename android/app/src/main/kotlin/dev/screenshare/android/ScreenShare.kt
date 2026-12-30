package dev.screenshare.android

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.display.DisplayManager
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import androidx.core.content.ContextCompat
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject

/**
 * Phía main thread của "live từ điện thoại": nhận tin từ trang, hỏi quyền chụp màn hình, nâng/hạ loại foreground
 * service và giữ đúng một [ScreenRtc]. Mọi đường dừng đều đi qua [stop].
 */
class ScreenShare(
    private val activity: Activity,
    /** Trang đang báo trong cuộc gọi (AndroidCall). */
    private val callActive: () -> Boolean,
    /** Bắt đầu/kết thúc chia sẻ: activity cập nhật PiP. */
    private val onChanged: () -> Unit,
) {
    private class Consent(val requestCode: Int, var quality: Quality)

    private val main = Handler(Looper.getMainLooper())
    private var reply: JavaScriptReplyProxy? = null
    private var consent: Consent? = null
    private var session: ScreenRtc? = null
    private var requestCount = 0

    /** Đang hỏi quyền hoặc đang chụp. */
    val busy get() = consent != null || session != null

    private val displays get() = activity.getSystemService(DisplayManager::class.java)

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) {}
        override fun onDisplayRemoved(displayId: Int) {}
        override fun onDisplayChanged(displayId: Int) {
            if (displayId != Display.DEFAULT_DISPLAY) return
            val metrics = metrics()
            session?.onDisplayChanged(metrics.widthPixels, metrics.heightPixels)
        }
    }

    /**
     * Tắt màn hình là dừng chia sẻ. Android 15 QPR1+ tự làm vậy khi khoá máy; bản cũ hơn vẫn chụp tiếp và gửi đi cả
     * màn hình khoá cùng thông báo trên đó.
     */
    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = stop("system")
    }

    fun onMessage(data: String?, replyProxy: JavaScriptReplyProxy) {
        val message = ScreenProtocol.parse(data) ?: return
        // hello chỉ hỏi "app có chụp được không": trang gửi lúc vừa tải, chưa thể đang gọi.
        if (message == PageMessage.Hello) {
            reply = replyProxy
            send(JSONObject().put("type", "hello").put("v", 1).put("video", true).put("audio", false))
            return
        }
        if (!callActive()) return
        reply = replyProxy
        when (message) {
            is PageMessage.CaptureStart -> start(message.quality)
            is PageMessage.CaptureQuality -> {
                consent?.quality = message.quality
                session?.setQuality(message.quality, announceStarted = false)
            }
            // Trang gửi cả khi chẳng chụp gì (vừa tải, rời trang): không trả lời, kẻo đụng lần capture-start ngay sau.
            PageMessage.CaptureStop -> stop("user")
            is PageMessage.PeerOpen -> session?.open(message) ?: sendPeerError(message.id, "peer-open")
            is PageMessage.PeerOffer -> session?.offer(message.id, message.iceRestart)
            is PageMessage.PeerAnswer -> session?.answer(message.id, message.sdp)
            is PageMessage.PeerCandidate -> session?.addCandidate(message.id, message.candidate)
            is PageMessage.PeerLimits -> session?.limits(message.id, message.limits)
            is PageMessage.PeerStats -> session?.stats(message.id)
            is PageMessage.PeerClose -> session?.close(message.id)
            PageMessage.Hello -> {}
        }
    }

    /** AD16: lần nào cũng hỏi hộp thoại của hệ thống. */
    private fun start(quality: Quality) {
        session?.let { return it.setQuality(quality, announceStarted = true) }
        consent?.let {
            it.quality = quality // hộp thoại đang mở: chỉ ghi nhớ lựa chọn mới nhất
            return
        }
        // Mã mới mỗi lần: kết quả của hộp thoại đã bỏ không được tính cho lần hỏi sau.
        val request = Consent(REQUEST_BASE + (requestCount++ % 1000), quality)
        consent = request
        onChanged() // tắt PiP tự động TRƯỚC khi rời sang hộp thoại
        val manager = activity.getSystemService(MediaProjectionManager::class.java)
        // Cả màn hình, không cho chọn "một app": chuyển sang app khác là người xem chỉ còn thấy màn đen.
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        } else {
            manager.createScreenCaptureIntent()
        }
        try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(intent, request.requestCode)
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "no screen capture dialog", e)
            stop("error")
        }
    }

    /** Intent kết quả là vé chụp màn hình: dùng ngay trong process này, không lưu, không chuyển đi đâu. */
    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val request = consent?.takeIf { it.requestCode == requestCode } ?: return
        consent = null
        if (resultCode != Activity.RESULT_OK || data == null) return ended("denied")
        if (!callActive()) return ended("system")
        // Android 14+: service phải mang loại mediaProjection TRƯỚC khi gọi getMediaProjection.
        if (!CallService.startSharing()) return ended("error")
        val projection = try {
            activity.getSystemService(MediaProjectionManager::class.java).getMediaProjection(resultCode, data)
        } catch (e: SecurityException) {
            Log.w(TAG, "getMediaProjection refused", e)
            null
        } catch (e: IllegalStateException) {
            Log.w(TAG, "getMediaProjection refused", e)
            null
        } ?: run {
            CallService.stopSharing()
            return ended("error")
        }

        val metrics = metrics()
        lateinit var created: ScreenRtc
        created = ScreenRtc(
            activity, projection, request.quality, metrics.widthPixels, metrics.heightPixels, metrics.densityDpi,
            object : ScreenRtc.Events {
                override fun onSend(message: JSONObject) {
                    main.post { if (session === created) send(message) }
                }

                override fun onEnded(reason: String) {
                    main.post { if (session === created) stop(reason) }
                }
            },
        )
        session = created
        displays.registerDisplayListener(displayListener, main)
        ContextCompat.registerReceiver(activity, screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
        created.start()
        onChanged()
    }

    /** Dừng hết: hộp thoại đang mở, chụp, mọi peer, loại service. [reason] null = không còn trang nào để báo. */
    fun stop(reason: String?) {
        val wasBusy = busy
        consent?.let {
            consent = null
            activity.finishActivity(it.requestCode)
        }
        session?.let {
            session = null
            displays.unregisterDisplayListener(displayListener)
            activity.unregisterReceiver(screenOff)
            it.release()
            CallService.stopSharing()
        }
        if (wasBusy) {
            if (reason != null) sendStopped(reason)
            onChanged()
        }
    }

    /** Trang tải lại / WebView bị huỷ. */
    fun reset() {
        reply = null
        stop(null)
    }

    private fun ended(reason: String) {
        sendStopped(reason)
        onChanged()
    }

    private fun metrics(): DisplayMetrics {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION") // WindowMetrics cần visual context và API 30; ở đây chỉ cần cỡ màn hình chính
        displays.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(metrics)
        return metrics
    }

    private fun sendStopped(reason: String) = send(JSONObject().put("type", "capture-stopped").put("reason", reason))

    private fun sendPeerError(id: String, op: String) = send(JSONObject().put("type", "peer-error").put("id", id).put("op", op))

    @SuppressLint("RequiresFeature") // proxy chỉ có khi listener đã gắn được, tức là WebView hỗ trợ
    private fun send(message: JSONObject) {
        reply?.postMessage(message.toString())
    }

    private companion object {
        const val TAG = "ScreenShare"
        const val REQUEST_BASE = 1000
    }
}
