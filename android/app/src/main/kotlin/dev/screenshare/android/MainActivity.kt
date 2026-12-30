package dev.screenshare.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.AudioManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.Rational
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONException
import org.json.JSONObject

/** Vỏ native quanh web app (docs/ANDROID.md): một WebView, cộng quyền mic, foreground service, fullscreen và PiP. */
class MainActivity : Activity() {
    private lateinit var origin: String
    private lateinit var webContainer: FrameLayout
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var errorView: View
    private var webView: WebView? = null
    private lateinit var screenShare: ScreenShare
    /** Cửa gửi trạng thái đường âm thanh về trang đang tải (AD22). */
    private var audioReply: JavaScriptReplyProxy? = null

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    // ---- Trạng thái cuộc gọi của trang đang tải (reset mỗi lần tải trang) ----
    /** Trang báo đang trong kênh voice. */
    private var callActive = false
    /** Trang có gửi tin qua AndroidCall (server mới). Khi đó chỉ tin này quyết định, mic test không bật service. */
    private var pageReportsCalls = false
    /** Trang đã được cấp mic (server cũ không gửi tin: đây là tín hiệu duy nhất). */
    private var micGranted = false
    private var visible = false

    private val pendingAudio = mutableListOf<PermissionRequest>()
    private var askedNotifications = false

    private val inCall get() = callActive || (micGranted && !pageReportsCalls)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = Prefs.origin(this)
        if (saved == null) {
            startActivity(Intent(this, SetupActivity::class.java))
            finish()
            return
        }
        origin = saved
        screenShare = ScreenShare(this, { callActive }, ::updatePip)

        setContentView(R.layout.activity_main)
        webContainer = findViewById(R.id.web_container)
        fullscreenContainer = findViewById(R.id.fullscreen_container)
        errorView = findViewById(R.id.error_view)
        applyInsets(findViewById(R.id.content))

        findViewById<Button>(R.id.retry).setOnClickListener { load() }
        findViewById<Button>(R.id.change_address).setOnClickListener {
            startActivity(Intent(this, SetupActivity::class.java))
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
        CallService.onExit = { finishAndRemoveTask() }
        CallService.onStopSharing = { screenShare.stop(it) }
        CallAudio.get(this).onState = { audioReply?.postMessage(it) }
        CallAudio.get(this).onVolumeStream = { volumeControlStream = it }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        createWebView()
        load()
    }

    // ---------- WebView ----------

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() {
        val web = WebView(this)
        web.setBackgroundColor(getColor(R.color.background)) // không chớp trắng lúc đang tải
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, false)
        }
        // false: renderer KHÔNG bị hạ ưu tiên khi WebView không hiện, vì cuộc gọi vẫn chạy trong đó.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = client
        web.webChromeClient = chrome
        addCallBridge(web)
        addScreenBridge(web)
        addAudioBridge(web)
        webContainer.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        webView = web
    }

    /** AD5: trang báo "đang gọi / hết gọi". Chỉ đúng origin của server, chỉ main frame, chỉ một loại tin. */
    private fun addCallBridge(web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "AndroidCall", setOf(origin)) { view, message, sourceOrigin, isMainFrame, _ ->
            if (view !== webView || !isMainFrame || !ServerAddress.isSameOrigin(sourceOrigin.toString(), origin)) return@addWebMessageListener
            val active = parseCallMessage(message.data) ?: return@addWebMessageListener
            pageReportsCalls = true
            callActive = active
            // Hết cuộc gọi thì hết live. Đứng trước syncService: chụp dừng trước, service dừng sau.
            if (!active) screenShare.stop("system")
            syncService()
        }
    }

    /**
     * AD14/AD15: trang điều khiển việc chụp và các kết nối video native (hợp đồng ở docs/ANDROID.md).
     * Cùng ranh giới với AndroidCall: đúng origin của server, chỉ main frame.
     */
    private fun addScreenBridge(web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "AndroidScreen", setOf(origin)) { view, message, sourceOrigin, isMainFrame, reply ->
            if (view !== webView || !isMainFrame || !ServerAddress.isSameOrigin(sourceOrigin.toString(), origin)) return@addWebMessageListener
            if (message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            screenShare.onMessage(message.data, reply)
        }
    }

    /** AD22: chọn đường âm thanh từ trang. Cùng ranh giới với AndroidCall. */
    private fun addAudioBridge(web: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(web, "AndroidAudio", setOf(origin)) { view, message, sourceOrigin, isMainFrame, reply ->
            if (view !== webView || !isMainFrame || !ServerAddress.isSameOrigin(sourceOrigin.toString(), origin)) return@addWebMessageListener
            if (message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            val request = AudioMessage.parse(message.data) ?: return@addWebMessageListener
            val callAudio = CallAudio.get(this)
            audioReply = reply
            if (request is AudioMessage.Select) callAudio.select(request.route)
            // Luôn trả lời: trang vừa tải chưa có trạng thái, và lựa chọn không đổi gì cũng cần xác nhận.
            reply.postMessage(callAudio.stateJson())
        }
    }

    private fun parseCallMessage(data: String?): Boolean? {
        if (data == null || data.length > 200) return null
        return try {
            val json = JSONObject(data)
            if (json.opt("type") == "call") json.opt("active") as? Boolean else null
        } catch (e: JSONException) {
            null
        }
    }

    private fun load() {
        errorView.visibility = View.GONE
        webView?.loadUrl("$origin/app")
    }

    private val client = object : WebViewClient() {
        /** AD7: chỉ origin của server ở lại trong app; http(s) khác mở bằng trình duyệt; scheme lạ bị chặn. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (ServerAddress.isSameOrigin(url, origin)) return false
            val scheme = request.url.scheme?.lowercase()
            if (request.isForMainFrame && (scheme == "http" || scheme == "https")) openExternal(request.url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            // Lớp thứ hai: điều hướng không qua shouldOverrideUrlLoading (vd form POST) sang origin khác.
            if (url.startsWith("http", ignoreCase = true) && !ServerAddress.isSameOrigin(url, origin)) {
                view.stopLoading()
                load()
                return
            }
            // Trang mới = cuộc gọi cũ đã chết (tải lại, điều hướng) mà có thể không kịp báo active:false.
            resetCall()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showError(error.description.toString())
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) showError("HTTP ${response.statusCode}")
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (ServerAddress.isSameOrigin(error.url, origin)) showError("SSL")
        }

        /** Renderer chết (crash hoặc hệ thống thu hồi RAM): dựng WebView mới, không để cả app chết theo. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "renderer gone, crashed=${detail.didCrash()}")
            if (view !== webView) return true
            destroyWebView()
            if (!isFinishing && !isDestroyed) {
                createWebView()
                load()
            }
            return true
        }
    }

    private fun showError(detail: String) {
        findViewById<TextView>(R.id.error_detail).text = getString(R.string.error_detail, origin, detail)
        errorView.visibility = View.VISIBLE
    }

    private fun openExternal(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "no browser", e)
        }
    }

    private fun destroyWebView() {
        hideFullscreen()
        denyPending()
        resetCall()
        webView?.let {
            webContainer.removeView(it)
            it.destroy()
        }
        webView = null
    }

    private val chrome = object : WebChromeClient() {
        /** Chỉ mic, chỉ cho đúng origin của server. Camera và mọi thứ khác bị từ chối. */
        override fun onPermissionRequest(request: PermissionRequest) {
            if (!ServerAddress.isSameOrigin(request.origin.toString(), origin) ||
                PermissionRequest.RESOURCE_AUDIO_CAPTURE !in request.resources
            ) {
                request.deny()
                return
            }
            if (granted(Manifest.permission.RECORD_AUDIO)) {
                grantAudio(request)
                requestMissing(notificationsToAsk())
                return
            }
            pendingAudio += request
            // Đang có hộp thoại rồi thì chỉ xếp hàng.
            if (pendingAudio.size == 1) requestMissing(listOf(Manifest.permission.RECORD_AUDIO) + notificationsToAsk())
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            pendingAudio.remove(request)
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) {
                callback.onCustomViewHidden()
                return
            }
            customView = view
            customViewCallback = callback
            fullscreenContainer.addView(view)
            fullscreenContainer.visibility = View.VISIBLE
            applyImmersive(true)
            updatePip()
        }

        override fun onHideCustomView() = hideFullscreen()
    }

    // ---------- Quyền ----------

    private fun granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** Thông báo chỉ hỏi một lần mỗi lần chạy; từ chối cũng không chặn mic. */
    private fun notificationsToAsk(): List<String> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || askedNotifications) return emptyList()
        if (granted(Manifest.permission.POST_NOTIFICATIONS)) return emptyList()
        askedNotifications = true
        return listOf(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun requestMissing(permissions: List<String>) {
        if (permissions.isNotEmpty()) requestPermissions(permissions.toTypedArray(), REQUEST_PERMISSIONS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode != REQUEST_PERMISSIONS) return
        // Đọc thẳng trạng thái quyền: grantResults rỗng khi hộp thoại bị ngắt ngang.
        val mic = granted(Manifest.permission.RECORD_AUDIO)
        val requests = pendingAudio.toList()
        pendingAudio.clear()
        requests.forEach { if (mic) grantAudio(it) else it.deny() }
        syncService()
    }

    private fun grantAudio(request: PermissionRequest) {
        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        micGranted = true
        syncService()
    }

    private fun denyPending() {
        pendingAudio.forEach { it.deny() }
        pendingAudio.clear()
    }

    // ---------- Cuộc gọi ----------

    private fun resetCall() {
        screenShare.reset() // trang cũ đã chết: dừng chụp, đóng mọi peer
        audioReply = null
        callActive = false
        pageReportsCalls = false
        micGranted = false
        syncService()
    }

    /**
     * Chỗ DUY NHẤT bật/tắt service. Bật (hoặc nâng loại khi vừa được cấp mic) chỉ khi activity đang hiện (AD4);
     * tắt thì lúc nào cũng được.
     */
    private fun syncService() {
        if (!inCall) CallService.stop(this) else if (visible) CallService.start(this)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (webView != null) screenShare.onActivityResult(requestCode, resultCode, data)
    }

    override fun onStart() {
        super.onStart()
        visible = true
        if (webView != null) syncService()
    }

    override fun onStop() {
        visible = false
        super.onStop()
    }

    // KHÔNG gọi webView.onPause()/pauseTimers(): cuộc gọi phải chạy tiếp ở nền.
    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        if (webView != null) {
            destroyWebView()
            CallService.onExit = null
            CallService.onStopSharing = null
            CallAudio.get(this).onState = null
            CallAudio.get(this).onVolumeStream = null
        }
        super.onDestroy()
    }

    // ---------- Back, fullscreen, PiP ----------

    @Deprecated("API < 33")
    @SuppressLint("GestureBackNavigation")
    override fun onBackPressed() = handleBack()

    /**
     * Fullscreen → lịch sử WebView → thoát. Đang gọi thì KHÔNG lùi lịch sử (đổi route có thể huỷ trang voice và
     * ngắt cuộc gọi trong im lặng): chỉ đưa app xuống nền.
     */
    private fun handleBack() {
        val web = webView
        when {
            customView != null -> hideFullscreen()
            inCall -> moveTaskToBack(true)
            web != null && errorView.visibility != View.VISIBLE && web.canGoBack() -> web.goBack()
            else -> finish()
        }
    }

    private fun hideFullscreen() {
        if (customView == null) return
        val callback = customViewCallback
        customView = null
        customViewCallback = null
        fullscreenContainer.removeAllViews()
        fullscreenContainer.visibility = View.GONE
        applyImmersive(false)
        updatePip()
        callback?.onCustomViewHidden()
    }

    private fun applyImmersive(on: Boolean) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (on) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
                }
            }
        }
        if (on) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private val supportsPip get() = packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    /** Đang chia sẻ màn hình thì không tự vào PiP: cửa sổ nhỏ nằm trên màn hình đang gửi đi, dễ thành gương soi gương. */
    private val autoPip get() = customView != null && !screenShare.busy

    private fun pipParams(): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) builder.setAutoEnterEnabled(autoPip)
        return builder.build()
    }

    /** AD9: PiP chỉ khi video đang toàn màn hình. API 31+ tự vào khi rời app; cũ hơn dùng onUserLeaveHint. */
    private fun updatePip() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && supportsPip) setPictureInPictureParams(pipParams())
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && autoPip && supportsPip) {
            try {
                enterPictureInPictureMode(pipParams())
            } catch (e: IllegalStateException) {
                Log.w(TAG, "PiP refused", e) // người dùng tắt PiP cho app
            }
        }
    }

    private companion object {
        const val TAG = "MainActivity"
        const val REQUEST_PERMISSIONS = 1
    }
}
