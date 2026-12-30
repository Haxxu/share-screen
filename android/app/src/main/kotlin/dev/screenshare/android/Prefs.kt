package dev.screenshare.android

import android.content.Context

/** Địa chỉ server gõ ở lần chạy đầu (AD6). Không nhúng domain nào vào APK. */
object Prefs {
    private const val FILE = "settings"
    private const val ORIGIN = "origin"

    private const val ROUTE = "audio-route"

    /** Đường âm thanh người dùng chọn (AD20). */
    fun route(context: Context): String? = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(ROUTE, null)

    fun saveRoute(context: Context, id: String) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(ROUTE, id).apply()
    }

    fun origin(context: Context): String? {
        val saved = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(ORIGIN, null) ?: return null
        return ServerAddress.normalize(saved, BuildConfig.DEBUG)
    }

    fun setOrigin(context: Context, origin: String) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(ORIGIN, origin).apply()
    }
}
