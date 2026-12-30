package dev.screenshare.android

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import kotlin.math.roundToInt

/**
 * Tin trang web gửi qua AndroidScreen (docs/ANDROID.md, "Live from the phone"): `{"type":"...", ...}`.
 * Đây là ranh giới tin cậy: trang chỉ được đúng những gì parse ra ở đây. Sai kiểu, quá cỡ, ngoài khoảng → null (bỏ qua).
 * Kotlin + org.json thuần để unit test được.
 */
sealed interface PageMessage {
    object Hello : PageMessage
    data class CaptureStart(val quality: Quality) : PageMessage
    data class CaptureQuality(val quality: Quality) : PageMessage
    object CaptureStop : PageMessage
    data class PeerOpen(val id: String, val iceServers: List<IceServerSpec>, val codec: String, val limits: Limits) : PageMessage
    data class PeerOffer(val id: String, val iceRestart: Boolean) : PageMessage
    data class PeerAnswer(val id: String, val sdp: String) : PageMessage
    data class PeerCandidate(val id: String, val candidate: CandidateSpec) : PageMessage
    data class PeerLimits(val id: String, val limits: Limits) : PageMessage
    data class PeerStats(val id: String) : PageMessage
    data class PeerClose(val id: String) : PageMessage
}

/** [motion] = mode "motion" (giữ fps); false = "detail" (giữ độ nét). */
data class Quality(val shortSide: Int, val fps: Int, val motion: Boolean)

/** null = không đặt trần (để WebRTC tự quyết). */
data class Limits(val maxBitrate: Int? = null, val maxFps: Int? = null, val scaleDownBy: Double = 1.0, val active: Boolean = true)

data class IceServerSpec(val urls: List<String>, val username: String, val credential: String)

data class CandidateSpec(val candidate: String, val sdpMid: String, val sdpMLineIndex: Int)

object ScreenProtocol {
    const val MAX_MESSAGE = 128 * 1024
    private const val MAX_SDP = 64 * 1024
    private const val MAX_CANDIDATE = 2048
    private const val MAX_ICE_SERVERS = 10
    private const val MAX_URLS = 8
    private const val MAX_TEXT = 512

    /** `<người xem>:<gen>`; tên theo đúng luật id của server. */
    private val ID = Regex("""^[A-Za-z0-9_-]{1,64}:[0-9]{1,10}$""")
    private val ICE_URL = Regex("""^(stun|turn|turns):[A-Za-z0-9._\-\[\]:]{1,300}(\?transport=(udp|tcp))?$""")
    val CODECS = setOf("auto", "H264", "AV1", "VP9", "VP8")

    fun parse(data: String?): PageMessage? {
        if (data == null || data.length > MAX_MESSAGE) return null
        return try {
            parseObject(JSONObject(data))
        } catch (e: JSONException) {
            null
        } catch (e: StackOverflowError) {
            null // JSON lồng quá sâu: parser của org.json đệ quy
        }
    }

    private fun parseObject(json: JSONObject): PageMessage? = when (json.string("type", 32)) {
        "hello" -> PageMessage.Hello
        "capture-start" -> quality(json)?.let { PageMessage.CaptureStart(it) }
        "capture-quality" -> quality(json)?.let { PageMessage.CaptureQuality(it) }
        "capture-stop" -> PageMessage.CaptureStop
        "peer-open" -> peerOpen(json)
        "peer-offer" -> id(json)?.let { id -> json.boolean("iceRestart", false)?.let { PageMessage.PeerOffer(id, it) } }
        "peer-answer" -> id(json)?.let { id -> json.string("sdp", MAX_SDP)?.let { PageMessage.PeerAnswer(id, it) } }
        "peer-candidate" -> id(json)?.let { id -> candidate(json.opt("candidate"))?.let { PageMessage.PeerCandidate(id, it) } }
        "peer-limits" -> id(json)?.let { id ->
            if (!json.has("limits")) null else limits(json.opt("limits"))?.let { PageMessage.PeerLimits(id, it) }
        }
        "peer-stats" -> id(json)?.let { PageMessage.PeerStats(it) }
        "peer-close" -> id(json)?.let { PageMessage.PeerClose(it) }
        else -> null
    }

    private fun id(json: JSONObject) = json.string("id", 80)?.takeIf { ID.matches(it) }

    private fun quality(json: JSONObject): Quality? {
        val shortSide = number(json.opt("shortSide"), 144.0, 2160.0) ?: return null
        val fps = number(json.opt("fps"), 1.0, 60.0) ?: return null
        val motion = when (json.opt("mode")) {
            "motion" -> true
            "detail" -> false
            else -> return null
        }
        return Quality(shortSide.roundToInt(), fps.roundToInt(), motion)
    }

    private fun peerOpen(json: JSONObject): PageMessage? {
        val id = id(json) ?: return null
        val servers = iceServers(json.opt("iceServers")) ?: return null
        val codec = if (json.isNull("codec")) "auto" else json.string("codec", 8)?.takeIf { it in CODECS } ?: return null
        val limits = if (json.isNull("limits")) Limits() else limits(json.opt("limits")) ?: return null
        return PageMessage.PeerOpen(id, servers, codec, limits)
    }

    /** Dạng RTCIceServer của trình duyệt. URL khác stun/turn/turns bị bỏ, không tới được libwebrtc. */
    private fun iceServers(value: Any?): List<IceServerSpec>? {
        if (value !is JSONArray || value.length() > MAX_ICE_SERVERS) return null
        val servers = mutableListOf<IceServerSpec>()
        for (i in 0 until value.length()) {
            val server = value.opt(i) as? JSONObject ?: return null
            val raw: List<Any?> = when (val urls = server.opt("urls")) {
                is String -> listOf(urls)
                is JSONArray -> if (urls.length() > MAX_URLS) return null else (0 until urls.length()).map { urls.opt(it) }
                else -> return null
            }
            val urls = raw.map { it as? String ?: return null }.filter { ICE_URL.matches(it) }
            val username = if (server.isNull("username")) "" else server.string("username", MAX_TEXT) ?: return null
            val credential = if (server.isNull("credential")) "" else server.string("credential", MAX_TEXT) ?: return null
            if (urls.isNotEmpty()) servers += IceServerSpec(urls, username, credential)
        }
        return servers
    }

    private fun limits(value: Any?): Limits? {
        val json = value as? JSONObject ?: return null
        val maxBitrate = if (json.isNull("maxBitrate")) null else number(json.opt("maxBitrate"), 10_000.0, 100_000_000.0) ?: return null
        val maxFps = if (json.isNull("maxFps")) null else number(json.opt("maxFps"), 1.0, 120.0) ?: return null
        val scale = if (json.isNull("scaleDownBy")) 1.0 else number(json.opt("scaleDownBy"), 1.0, 16.0) ?: return null
        val active = json.boolean("active", true) ?: return null
        return Limits(maxBitrate?.roundToInt(), maxFps?.roundToInt(), scale, active)
    }

    private fun candidate(value: Any?): CandidateSpec? {
        val json = value as? JSONObject ?: return null
        val candidate = json.string("candidate", MAX_CANDIDATE) ?: return null
        val mid = if (json.isNull("sdpMid")) "" else json.string("sdpMid", 32) ?: return null
        val index = if (json.isNull("sdpMLineIndex")) 0.0 else number(json.opt("sdpMLineIndex"), 0.0, 64.0) ?: return null
        return CandidateSpec(candidate, mid, index.toInt())
    }

    /** opt* của org.json tự đổi kiểu (số → chuỗi...), nên kiểm kiểu thật. */
    private fun JSONObject.string(key: String, max: Int): String? = (opt(key) as? String)?.takeIf { it.length <= max }

    private fun JSONObject.boolean(key: String, default: Boolean): Boolean? = if (isNull(key)) default else opt(key) as? Boolean

    private fun number(value: Any?, min: Double, max: Double): Double? =
        (value as? Number)?.toDouble()?.takeIf { it >= min && it <= max } // NaN trượt cả hai so sánh
}
