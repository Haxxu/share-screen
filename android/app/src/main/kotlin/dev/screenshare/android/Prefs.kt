package dev.screenshare.android

import android.content.Context

/** Địa chỉ server gõ ở lần chạy đầu (AD6). Không nhúng domain nào vào APK. */
object Prefs {
    private const val FILE = "settings"
    private const val ORIGIN = "origin"

    fun origin(context: Context): String? {
        val saved = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(ORIGIN, null) ?: return null
        return ServerAddress.normalize(saved, BuildConfig.DEBUG)
    }

    fun setOrigin(context: Context, origin: String) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(ORIGIN, origin).apply()
    }
}
