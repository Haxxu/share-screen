package dev.screenshare.android

import org.json.JSONException
import org.json.JSONObject

/*
 * Quyết định đường âm thanh (docs/ANDROID.md AD19-AD22). Kotlin thuần, không đụng Android, để unit test được;
 * CallAudio đọc thiết bị thật, hỏi ở đây rồi thi hành.
 */

enum class Route(val id: String) {
    AUTO("auto"),
    HEADSET_PHONE_MIC("headset-phone-mic"),
    HEADSET("headset"),
    SPEAKER("speaker"),
    EARPIECE("earpiece"),
    ;

    companion object {
        fun of(id: String?) = entries.firstOrNull { it.id == id }
    }
}

enum class PortType { SPEAKER, EARPIECE, MIC, WIRED_HEADSET, WIRED_HEADPHONES, USB_HEADSET, USB_DEVICE, BT_SCO, BT_A2DP, BLE_HEADSET, BLE_SPEAKER, OTHER }

/** Một thiết bị Android liệt kê (một tai nghe thường hiện thành nhiều "port": A2DP, SCO, mic...). */
data class Port(val type: PortType, val sink: Boolean, val name: String = "")

enum class Kind { WIRED, USB, BLE, CLASSIC }

/** [hiFi]: phát được chất lượng cao khi KHÔNG ở chế độ đàm thoại (Bluetooth Classic cần A2DP). */
data class Headset(val kind: Kind, val name: String, val hasMic: Boolean, val hiFi: Boolean) {
    val key get() = "$kind:$name"
}

fun headsetsOf(ports: List<Port>): List<Headset> {
    fun of(vararg types: PortType) = ports.filter { it.type in types }
    val result = mutableListOf<Headset>()
    val wired = of(PortType.WIRED_HEADSET, PortType.WIRED_HEADPHONES)
    if (wired.any { it.sink }) result += Headset(Kind.WIRED, "", wired.any { it.type == PortType.WIRED_HEADSET }, true)
    val usb = of(PortType.USB_HEADSET, PortType.USB_DEVICE)
    usb.filter { it.sink }.map { it.name }.distinct().forEach { name ->
        result += Headset(Kind.USB, name, usb.any { !it.sink && it.name == name }, true)
    }
    val ble = of(PortType.BLE_HEADSET, PortType.BLE_SPEAKER)
    ble.filter { it.sink }.map { it.name }.distinct().forEach { name ->
        result += Headset(Kind.BLE, name, ble.any { it.type == PortType.BLE_HEADSET && it.name == name }, true)
    }
    val classic = of(PortType.BT_SCO, PortType.BT_A2DP)
    classic.filter { it.sink }.map { it.name }.distinct().forEach { name ->
        val mine = classic.filter { it.name == name }
        result += Headset(Kind.CLASSIC, name, mine.any { it.type == PortType.BT_SCO }, mine.any { it.type == PortType.BT_A2DP })
    }
    return result
}

/** Trang phải ép khử echo thế nào để đường đã chọn dùng được (AD21). */
enum class Aec(val id: String) { KEEP("keep"), ON("on"), OFF("off") }

enum class Sco(val id: String) { OFF("off"), CONNECTING("connecting"), ON("on"), FAILED("failed") }

data class RouteOption(val route: Route, val available: Boolean, val why: String? = null)

data class Decision(
    val active: Route,
    val headset: Headset?,
    val options: List<RouteOption>,
    /** true = MODE_IN_COMMUNICATION + thiết bị đàm thoại; false = MODE_NORMAL, không giữ thiết bị nào. */
    val communication: Boolean,
    /** Đường ra đàm thoại cần đặt (null khi [communication] = false). */
    val device: PortType?,
    val aec: Aec,
    /** Mic trang nên mở: "speakerphone" để WebView không tự bật SCO, "default" khi cần mic tai nghe. */
    val mic: String,
    val wantsSco: Boolean,
    val reason: String? = null,
)

class RoutePolicy(choice: Route = Route.AUTO, private val scoTimeoutMs: Long = 5_000) {
    var choice = choice
        private set

    /** Cũ nhất đứng đầu: phần tử cuối là tai nghe "thắng". */
    private var headsets = listOf<Headset>()
    private var hasEarpiece = false
    private var started = false

    /** Tai nghe vừa cắm trong khi đang chọn loa: tạm theo tự động cho tới khi rút ra hoặc chọn lại. */
    private var newHeadset: String? = null
    private val scoFailed = mutableSetOf<String>()
    private var scoSince: Long? = null
    private var choiceBeforeToggle = Route.AUTO

    fun onPorts(ports: List<Port>) {
        hasEarpiece = ports.any { it.type == PortType.EARPIECE && it.sink }
        val now = headsetsOf(ports)
        val keys = now.map { it.key }.toSet()
        val known = headsets.map { it.key }.toSet()
        val kept = headsets.mapNotNull { old -> now.firstOrNull { it.key == old.key } }
        // Lần đầu không biết cái nào cắm sau: theo thứ tự ưu tiên của Android (dây > USB > BLE > Bluetooth).
        val added = now.filter { it.key !in known }.let { if (started) it else it.asReversed() }
        headsets = kept + added
        if (started && added.isNotEmpty() && (choice == Route.SPEAKER || choice == Route.EARPIECE)) newHeadset = added.last().key
        if (newHeadset !in keys) newHeadset = null
        scoFailed.retainAll(keys)
        started = true
    }

    fun select(route: Route) {
        choice = route
        newHeadset = null
        scoFailed.clear()
        scoSince = null
    }

    /** Nút trên thông báo: tai nghe ↔ loa ngoài; không có tai nghe thì loa ngoài ↔ loa thoại. */
    fun toggleTarget(): Route {
        val d = decide()
        return when {
            d.headset != null && d.active != Route.SPEAKER && d.active != Route.EARPIECE -> Route.SPEAKER
            d.headset != null -> Route.AUTO
            d.active == Route.SPEAKER && hasEarpiece -> Route.EARPIECE
            else -> Route.SPEAKER
        }
    }

    fun toggle() {
        val target = toggleTarget()
        if (target == Route.SPEAKER && choice != Route.SPEAKER && choice != Route.EARPIECE) choiceBeforeToggle = choice
        select(if (target == Route.AUTO) choiceBeforeToggle else target)
    }

    fun decide(): Decision {
        val h = headsets.lastOrNull()
        val options = listOf(
            RouteOption(Route.AUTO, true),
            headsetPhoneMic(h),
            when {
                h == null -> RouteOption(Route.HEADSET, false, "no-headset")
                !h.hasMic -> RouteOption(Route.HEADSET, false, "no-mic")
                else -> RouteOption(Route.HEADSET, true)
            },
            RouteOption(Route.SPEAKER, true),
            RouteOption(Route.EARPIECE, hasEarpiece, if (hasEarpiece) null else "no-earpiece"),
        )
        fun usable(route: Route) = options.first { it.route == route }.available

        val auto = when {
            h == null -> Route.SPEAKER
            h.kind != Kind.CLASSIC && h.hasMic -> Route.HEADSET
            h.hiFi -> Route.HEADSET_PHONE_MIC
            h.hasMic -> Route.HEADSET
            else -> Route.SPEAKER
        }
        val wanted = if (choice == Route.AUTO || newHeadset != null) Route.AUTO else choice
        var active = if (wanted != Route.AUTO && usable(wanted)) wanted else auto
        var reason = if (wanted != Route.AUTO && !usable(wanted)) "unavailable" else null
        if (active == Route.HEADSET && h != null && h.key in scoFailed) {
            active = if (usable(Route.HEADSET_PHONE_MIC)) Route.HEADSET_PHONE_MIC else Route.SPEAKER
            reason = "sco-failed"
        }

        val classic = h?.kind == Kind.CLASSIC
        return when (active) {
            // Bluetooth: chỉ cần WebView mở mic kiểu đàm thoại là rơi sang SCO/LE voice, nên phải tắt khử echo.
            Route.HEADSET_PHONE_MIC -> Decision(
                active, h, options, false, null,
                if (classic || h?.kind == Kind.BLE) Aec.OFF else Aec.KEEP, "speakerphone", false, reason,
            )
            // SCO: tiếng phải phát kiểu đàm thoại (khử echo bật) mới đi vào đường SCO.
            Route.HEADSET -> Decision(
                active, h, options, true,
                when (h!!.kind) {
                    Kind.WIRED -> PortType.WIRED_HEADSET
                    Kind.USB -> PortType.USB_HEADSET
                    Kind.BLE -> PortType.BLE_HEADSET
                    Kind.CLASSIC -> PortType.BT_SCO
                },
                if (classic) Aec.ON else Aec.KEEP, "default", classic, reason,
            )
            // Loa ngoài khi đang cắm tai nghe: chỉ tiếng kiểu đàm thoại mới ra được loa.
            Route.SPEAKER -> Decision(active, h, options, true, PortType.SPEAKER, if (h != null) Aec.ON else Aec.KEEP, "speakerphone", false, reason)
            else -> Decision(active, h, options, true, PortType.EARPIECE, Aec.ON, "default", false, reason)
        }
    }

    private fun headsetPhoneMic(h: Headset?): RouteOption {
        val why = when {
            h == null -> "no-headset"
            // Tai nghe dây/USB có mic: Android chọn mic theo tai nghe, app không ép được mic điện thoại.
            (h.kind == Kind.WIRED || h.kind == Kind.USB) && h.hasMic -> "wired-mic"
            !h.hiFi -> "no-hifi"
            else -> null
        }
        return RouteOption(Route.HEADSET_PHONE_MIC, why == null, why)
    }

    /**
     * Theo dõi SCO. [wanted]: đường hiện tại cần SCO; [connected]: SCO đang thông. Quá hạn mà chưa thông (hoặc bị
     * tai nghe cắt) → FAILED, lần decide() sau lùi về mic điện thoại.
     */
    fun sco(wanted: Boolean, connected: Boolean, nowMs: Long): Sco {
        val key = headsets.lastOrNull()?.key
        if (!wanted || key == null) {
            scoSince = null
            return if (key != null && key in scoFailed) Sco.FAILED else Sco.OFF
        }
        if (connected) {
            scoSince = null
            return Sco.ON
        }
        val since = scoSince ?: nowMs.also { scoSince = it }
        if (nowMs - since < scoTimeoutMs) return Sco.CONNECTING
        scoFailed += key
        scoSince = null
        return Sco.FAILED
    }
}

/** Tin trang gửi qua AndroidAudio. Ranh giới tin cậy: sai kiểu, quá cỡ, id lạ → null. */
sealed interface AudioMessage {
    object Get : AudioMessage
    data class Select(val route: Route) : AudioMessage

    companion object {
        fun parse(data: String?): AudioMessage? {
            if (data == null || data.length > 200) return null
            return try {
                val json = JSONObject(data)
                when (json.opt("type")) {
                    "get" -> Get
                    "route" -> (json.opt("id") as? String)?.let { Route.of(it) }?.let { Select(it) }
                    else -> null
                }
            } catch (e: JSONException) {
                null
            } catch (e: StackOverflowError) {
                null
            }
        }
    }
}
