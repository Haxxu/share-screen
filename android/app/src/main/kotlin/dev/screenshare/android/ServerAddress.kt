package dev.screenshare.android

/**
 * Chuẩn hoá địa chỉ server người dùng gõ và so khớp origin (scheme + host + port). Kotlin thuần để unit test được.
 * Đây là ranh giới bảo mật (AD7): chỉ đúng origin này được ở lại trong WebView, được mic và được gọi native.
 */
object ServerAddress {
    private val URL = Regex("""^([a-zA-Z][a-zA-Z0-9+.\-]*)://([^/?#\\]*)""")
    private val AUTHORITY = Regex("""^([a-z0-9_\-]+(?:\.[a-z0-9_\-]+)*\.?|\[[0-9a-f:.]+])(?::([0-9]{1,5}))?$""")

    /** Origin dạng chuẩn của một URL http(s): chữ thường, bỏ port mặc định. Null = không phải http(s) hoặc có user@. */
    fun originOf(url: String): String? {
        val match = URL.find(url) ?: return null
        val scheme = match.groupValues[1].lowercase()
        if (scheme != "http" && scheme != "https") return null
        val authority = match.groupValues[2]
        // Chỉ hạ chữ hoa ASCII: ký tự lạ (vd chữ Kelvin) không được "biến" thành chữ thường hợp lệ.
        if (authority.any { it.code > 127 }) return null
        val parts = AUTHORITY.find(authority.lowercase()) ?: return null
        val host = parts.groupValues[1]
        val portText = parts.groupValues[2]
        val default = if (scheme == "https") 443 else 80
        val port = if (portText.isEmpty()) default else portText.toInt()
        if (port !in 1..65535) return null
        return if (port == default) "$scheme://$host" else "$scheme://$host:$port"
    }

    /**
     * Địa chỉ người dùng gõ → origin để lưu. Không ghi scheme thì là https.
     * http chỉ nhận cho đúng "localhost" và chỉ khi [allowHttpLocalhost] (bản debug).
     */
    fun normalize(input: String, allowHttpLocalhost: Boolean): String? {
        val text = input.trim()
        if (text.isEmpty() || text.any { it.isWhitespace() }) return null
        val origin = originOf(if ("://" in text) text else "https://$text") ?: return null
        if (origin.startsWith("https://")) return origin
        val host = origin.removePrefix("http://").substringBefore(':')
        return if (allowHttpLocalhost && host == "localhost") origin else null
    }

    fun isSameOrigin(url: String, origin: String): Boolean = originOf(url) == origin
}
