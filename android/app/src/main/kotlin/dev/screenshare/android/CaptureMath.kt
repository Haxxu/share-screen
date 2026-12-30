package dev.screenshare.android

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Kích thước chụp và nhịp frame. Kotlin thuần để unit test được. */
object CaptureMath {
    /** Encoder phần cứng ghét số lẻ; bội của 8 giữ được cả 720 lẫn 1080. */
    private const val ALIGN = 8
    private const val MAX_LONG_SIDE = 3840

    data class Size(val width: Int, val height: Int)

    /** Cạnh ngắn = độ phân giải người dùng chọn (AD17), giữ tỉ lệ màn hình, không phóng to. */
    fun size(displayWidth: Int, displayHeight: Int, shortSide: Int): Size {
        val w = max(displayWidth, ALIGN)
        val h = max(displayHeight, ALIGN)
        val short = min(w, h)
        val long = max(w, h)
        val scale = minOf(1.0, shortSide.toDouble() / short, MAX_LONG_SIDE.toDouble() / long)
        return Size(align(w * scale), align(h * scale))
    }

    private fun align(value: Double) = max(ALIGN, (value / ALIGN).roundToInt() * ALIGN)
}

/**
 * Trần fps: màn hình 90/120 Hz đẩy frame nhanh hơn mức cần. Giữ "hạn frame kế tiếp" thay vì khoảng cách tối thiểu,
 * để 90 Hz với trần 60 ra gần 60 chứ không tụt còn 45.
 */
class FramePacer(fps: Int) {
    private var interval = 0L
    private var due = Long.MIN_VALUE

    var fps: Int = 0
        set(value) {
            field = value
            interval = 1_000_000_000L / value
            due = Long.MIN_VALUE
        }

    init {
        this.fps = fps
    }

    fun accept(nowNs: Long): Boolean {
        if (due != Long.MIN_VALUE && nowNs < due - interval / 4) return false
        due = if (due == Long.MIN_VALUE) nowNs + interval else max(due + interval, nowNs)
        return true
    }
}
