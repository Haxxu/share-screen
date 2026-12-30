package dev.screenshare.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptureMathTest {
    private fun size(w: Int, h: Int, short: Int) = CaptureMath.size(w, h, short).let { it.width to it.height }

    @Test
    fun shortSideKeepsAspectAndOrientation() {
        assertEquals(720 to 1600, size(1080, 2400, 720))
        assertEquals(1600 to 720, size(2400, 1080, 720))
        assertEquals(1080 to 2400, size(1080, 2400, 1080))
        assertEquals(720 to 1280, size(1440, 2560, 720))
    }

    @Test
    fun neverUpscalesAndAligns() {
        assertEquals(720 to 1280, size(720, 1280, 1080))
        for ((w, h) in listOf(1080 to 2340, 1344 to 2992, 1812 to 2176, 904 to 2316)) {
            for (short in listOf(144, 720, 1080, 2160)) {
                val s = CaptureMath.size(w, h, short)
                assertEquals(0, s.width % 8)
                assertEquals(0, s.height % 8)
                assertTrue(minOf(s.width, s.height) <= minOf(short, w) + 4)
                assertTrue(maxOf(s.width, s.height) <= 3840)
            }
        }
    }

    private fun sent(screenHz: Int, cap: Int): Int {
        val pacer = FramePacer(cap)
        return (0 until screenHz).count { pacer.accept(it * 1_000_000_000L / screenHz) }
    }

    @Test
    fun pacerCapsFrameRate() {
        assertEquals(30, sent(60, 30))
        assertEquals(60, sent(60, 60))
        assertTrue(sent(120, 30) in 30..31) // frame đầu lệch pha nửa nhịp
        assertTrue(sent(90, 60) in 58..62)
        assertEquals(5, sent(5, 30)) // nguồn chậm hơn trần thì không bỏ frame nào
    }
}
