package dev.screenshare.android

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

/**
 * Foreground service sống đúng bằng cuộc gọi (AD3): giữ quyền dùng mic khi app không còn trên màn hình.
 * Mọi thứ cấp cho cuộc gọi (âm thanh, wake lock, Wi-Fi lock) được nhả trong onDestroy, nên mọi đường dừng đều sạch.
 */
class CallService : Service() {
    private var audio: CallAudio? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var foreground = false
    /** Đang chụp màn hình: service phải mang thêm loại mediaProjection. */
    private var sharing = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.channel_call), NotificationManager.IMPORTANCE_LOW),
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startCall()
            ACTION_TOGGLE_ROUTE -> if (foreground) audio?.toggle() else stopSelf()
            ACTION_STOP_SHARING -> if (foreground) onStopSharing?.invoke("user") else stopSelf()
            ACTION_EXIT -> {
                onExit?.invoke()
                stopSelf()
            }
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun startCall() {
        val mic = hasMic()
        // Đang chụp màn hình thì giữ nguyên loại mediaProjection; không giữ được thì ngừng chia sẻ, cuộc gọi vẫn chạy.
        if (sharing && !promote(mic, projection = true)) {
            sharing = false
            onStopSharing?.invoke("error")
        }
        // Có quyền mic thì thử cả hai loại; hệ thống từ chối thì vẫn giữ được phần nghe.
        if (!sharing && !(mic && promote(true)) && !promote(false)) {
            stopSelf()
            return
        }
        foreground = true
        holdLocks()
        if (audio == null) {
            audio = CallAudio.get(this).also {
                it.onChanged = { if (foreground) updateNotification() }
                it.start()
            }
        }
    }

    private fun hasMic() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /**
     * AD16: thêm mediaProjection vào các loại đang chạy. Android 14+ đòi: người dùng đã đồng ý ở hộp thoại, rồi
     * startForeground với loại này, rồi mới getMediaProjection.
     */
    private fun share(on: Boolean): Boolean {
        if (!foreground) return false
        sharing = on
        if (on) {
            if (promote(hasMic(), projection = true)) return true
            sharing = false
            return false
        }
        // Bỏ loại mediaProjection. Bị từ chối (app đang ở nền) thì thà để nguyên còn hơn tụt mất loại microphone.
        if (!promote(hasMic())) updateNotification()
        return true
    }

    private fun promote(microphone: Boolean, projection: Boolean = false): Boolean = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            if (microphone && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (projection) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            startForeground(NOTIFICATION_ID, notification(), type)
        } else {
            startForeground(NOTIFICATION_ID, notification())
        }
        true
    } catch (e: SecurityException) {
        Log.w(TAG, "startForeground refused", e)
        false
    } catch (e: IllegalStateException) {
        // Gồm ForegroundServiceStartNotAllowedException (API 31+).
        Log.w(TAG, "startForeground not allowed", e)
        false
    }

    private fun updateNotification() {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val routeLabel = when (audio?.toggleTarget) {
            Route.EARPIECE -> R.string.action_earpiece
            Route.AUTO -> R.string.action_headset
            else -> R.string.action_speaker
        }
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(if (sharing) R.string.share_title else R.string.call_title))
            .setContentText(getString(if (sharing) R.string.share_text else R.string.call_text))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_CALL)
        // Nút đầu tiên: thấy ngay khi đang chia sẻ. Chỉ dừng chia sẻ, không rời cuộc gọi.
        if (sharing) builder.addAction(action(R.string.action_stop_sharing, ACTION_STOP_SHARING, 3))
        builder
            .addAction(action(routeLabel, ACTION_TOGGLE_ROUTE, 1))
            .addAction(action(R.string.action_exit, ACTION_EXIT, 2))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    private fun action(label: Int, action: String, request: Int): Notification.Action {
        val intent = PendingIntent.getService(this, request, Intent(this, CallService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_notification), getString(label), intent).build()
    }

    /** CPU thức khi tắt màn hình; Wi-Fi không ngủ đông (từ Android 14 hệ thống bỏ chế độ high-perf nên không xin nữa). */
    private fun holdLocks() {
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "screenshare:call")
                .apply {
                    setReferenceCounted(false)
                    acquire(MAX_CALL_MS)
                }
        }
        if (wifiLock == null && Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            @Suppress("DEPRECATION")
            wifiLock = applicationContext.getSystemService(WifiManager::class.java)
                .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "screenshare:call")
                .apply {
                    setReferenceCounted(false)
                    acquire()
                }
        }
    }

    /** Vuốt app khỏi Recents = thoát hẳn. Task khác (màn hình nhập địa chỉ) bị vuốt thì không liên quan. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (rootIntent?.component?.className != SetupActivity::class.java.name) stopSelf()
    }

    override fun onDestroy() {
        foreground = false // để share(false) bên dưới không gọi startForeground giữa lúc đang huỷ
        // Vuốt khỏi Recents: activity có thể không được onDestroy, service phải tự dừng việc chụp.
        if (sharing) onStopSharing?.invoke("system")
        audio?.onChanged = null
        audio?.stop()
        audio = null
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        wifiLock?.takeIf { it.isHeld }?.release()
        wifiLock = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "CallService"
        private const val CHANNEL = "call"
        private const val NOTIFICATION_ID = 1
        private const val MAX_CALL_MS = 12L * 60 * 60 * 1000
        private const val ACTION_START = "dev.screenshare.android.START"
        private const val ACTION_TOGGLE_ROUTE = "dev.screenshare.android.TOGGLE_ROUTE"
        private const val ACTION_EXIT = "dev.screenshare.android.EXIT"
        private const val ACTION_STOP_SHARING = "dev.screenshare.android.STOP_SHARING"

        /** Service đang sống (cùng process, chỉ đụng trên main thread). */
        private var instance: CallService? = null

        /** Nút "Dừng chia sẻ" và các đường service tự dừng gọi về đây; tham số là lý do báo cho trang. */
        var onStopSharing: ((String) -> Unit)? = null

        /** false = không nâng được loại service, tức là chưa được phép chụp màn hình. */
        fun startSharing(): Boolean = instance?.share(true) ?: false

        fun stopSharing() {
            instance?.share(false)
        }

        /** MainActivity đăng ký để nút "Thoát" đóng được app (cùng process, gọi trên main thread). */
        var onExit: (() -> Unit)? = null

        /**
         * Chỉ gọi khi activity đang hiện (AD4). Dùng startService chứ không startForegroundService: app đang ở
         * foreground nên được phép, và lỡ stop() ngay sau đó cũng không bị hệ thống crash vì "chưa kịp startForeground".
         */
        fun start(context: Context) {
            try {
                context.startService(Intent(context, CallService::class.java).setAction(ACTION_START))
            } catch (e: IllegalStateException) {
                Log.w(TAG, "startService not allowed", e)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, CallService::class.java))
        }
    }
}
