package dev.screenshare.android

import dev.screenshare.android.PortType.BLE_HEADSET
import dev.screenshare.android.PortType.BT_A2DP
import dev.screenshare.android.PortType.BT_SCO
import dev.screenshare.android.PortType.EARPIECE
import dev.screenshare.android.PortType.MIC
import dev.screenshare.android.PortType.SPEAKER
import dev.screenshare.android.PortType.USB_DEVICE
import dev.screenshare.android.PortType.WIRED_HEADPHONES
import dev.screenshare.android.PortType.WIRED_HEADSET
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AudioRoutesTest {
    private val phone = listOf(Port(SPEAKER, true), Port(EARPIECE, true), Port(MIC, false))
    private val buds = listOf(Port(BT_A2DP, true, "Buds"), Port(BT_SCO, true, "Buds"), Port(BT_SCO, false, "Buds"))
    private val car = listOf(Port(BT_SCO, true, "Car"), Port(BT_SCO, false, "Car"))
    private val bt2 = listOf(Port(BT_A2DP, true, "Speaker2"))
    private val le = listOf(Port(BLE_HEADSET, true, "LE"), Port(BLE_HEADSET, false, "LE"))
    private val wired = listOf(Port(WIRED_HEADSET, true), Port(WIRED_HEADSET, false))
    private val headphones = listOf(Port(WIRED_HEADPHONES, true))
    private val usb = listOf(Port(USB_DEVICE, true, "USB"), Port(USB_DEVICE, false, "USB"))
    private val dac = listOf(Port(USB_DEVICE, true, "DAC"))

    private fun policy(vararg extra: List<Port>, choice: Route = Route.AUTO) =
        RoutePolicy(choice).apply { onPorts(phone + extra.flatMap { it }) }

    private fun RoutePolicy.plug(vararg extra: List<Port>) = onPorts(phone + extra.flatMap { it })

    private data class Case(val name: String, val ports: List<Port>, val choice: Route, val active: Route, val aec: Aec, val comm: Boolean)

    @Test
    fun table() {
        val cases = listOf(
            Case("nothing", emptyList(), Route.AUTO, Route.SPEAKER, Aec.KEEP, true),
            Case("classic BT", buds, Route.AUTO, Route.HEADSET_PHONE_MIC, Aec.OFF, false),
            Case("classic BT, headset mic", buds, Route.HEADSET, Route.HEADSET, Aec.ON, true),
            Case("BLE audio", le, Route.AUTO, Route.HEADSET, Aec.KEEP, true),
            Case("BLE audio, phone mic", le, Route.HEADSET_PHONE_MIC, Route.HEADSET_PHONE_MIC, Aec.OFF, false),
            Case("wired with mic", wired, Route.AUTO, Route.HEADSET, Aec.KEEP, true),
            Case("wired with mic cannot use phone mic", wired, Route.HEADSET_PHONE_MIC, Route.HEADSET, Aec.KEEP, true),
            Case("USB with mic", usb, Route.AUTO, Route.HEADSET, Aec.KEEP, true),
            Case("headphones", headphones, Route.AUTO, Route.HEADSET_PHONE_MIC, Aec.KEEP, false),
            Case("headphones have no mic", headphones, Route.HEADSET, Route.HEADSET_PHONE_MIC, Aec.KEEP, false),
            Case("USB DAC", dac, Route.AUTO, Route.HEADSET_PHONE_MIC, Aec.KEEP, false),
            Case("mono SCO headset", car, Route.AUTO, Route.HEADSET, Aec.ON, true),
            Case("speaker with headset keeps AEC on", buds, Route.SPEAKER, Route.SPEAKER, Aec.ON, true),
            Case("speaker without headset keeps user AEC", emptyList(), Route.SPEAKER, Route.SPEAKER, Aec.KEEP, true),
            Case("earpiece", emptyList(), Route.EARPIECE, Route.EARPIECE, Aec.ON, true),
            Case("remembered headset while absent", emptyList(), Route.HEADSET, Route.SPEAKER, Aec.KEEP, true),
        )
        for (c in cases) {
            val d = policy(c.ports, choice = c.choice).decide()
            assertEquals(c.name, c.active, d.active)
            assertEquals(c.name, c.aec, d.aec)
            assertEquals(c.name, c.comm, d.communication)
        }
    }

    @Test
    fun unavailableRoutesSayWhy() {
        fun why(vararg extra: List<Port>, route: Route) = policy(*extra).decide().options.first { it.route == route }.why
        assertEquals("no-headset", why(route = Route.HEADSET))
        assertEquals("no-headset", why(route = Route.HEADSET_PHONE_MIC))
        assertEquals("no-mic", why(headphones, route = Route.HEADSET))
        assertEquals("wired-mic", why(wired, route = Route.HEADSET_PHONE_MIC))
        assertEquals("no-hifi", why(car, route = Route.HEADSET_PHONE_MIC))
        assertNull(why(buds, route = Route.HEADSET_PHONE_MIC))
        assertEquals("no-earpiece", RoutePolicy().apply { onPorts(listOf(Port(SPEAKER, true))) }.decide().options.first { it.route == Route.EARPIECE }.why)
    }

    @Test
    fun lastConnectedWinsAndUnplugGoesBack() {
        val p = policy(buds)
        p.plug(buds, wired)
        assertEquals(Kind.WIRED, p.decide().headset?.kind)
        p.plug(buds)
        assertEquals("Buds", p.decide().headset?.name)
        p.plug(buds, bt2)
        assertEquals("Speaker2", p.decide().headset?.name)
        p.plug(bt2)
        p.plug(bt2, buds)
        assertEquals("Buds", p.decide().headset?.name)
        p.plug()
        assertEquals(Route.SPEAKER, p.decide().active)
    }

    @Test
    fun wiredWinsWhenBothPresentAtStart() {
        assertEquals(Kind.WIRED, policy(buds, wired).decide().headset?.kind)
    }

    @Test
    fun manualSpeakerYieldsToNewHeadsetThenReturns() {
        val p = policy(choice = Route.SPEAKER)
        p.plug(buds)
        assertEquals(Route.HEADSET_PHONE_MIC, p.decide().active)
        assertEquals(Route.SPEAKER, p.choice)
        p.plug()
        assertEquals(Route.SPEAKER, p.decide().active)
        p.plug(buds)
        p.select(Route.SPEAKER)
        assertEquals(Route.SPEAKER, p.decide().active)
    }

    @Test
    fun rememberedSpeakerAppliesWhenCallStartsWithHeadset() {
        assertEquals(Route.SPEAKER, policy(buds, choice = Route.SPEAKER).decide().active)
    }

    @Test
    fun rememberedHeadsetMicComesBackWithTheDevice() {
        val p = policy(choice = Route.HEADSET)
        assertEquals("unavailable", p.decide().reason)
        p.plug(buds)
        assertEquals(Route.HEADSET, p.decide().active)
        assertNull(p.decide().reason)
    }

    @Test
    fun scoTimeoutFallsBackUntilPickedAgainOrReconnected() {
        val p = policy(buds, choice = Route.HEADSET)
        assertEquals(Sco.CONNECTING, p.sco(true, false, 0))
        assertEquals(Sco.CONNECTING, p.sco(true, false, 4_999))
        assertEquals(Sco.FAILED, p.sco(true, false, 5_000))
        assertEquals(Route.HEADSET_PHONE_MIC, p.decide().active)
        assertEquals("sco-failed", p.decide().reason)
        assertEquals(Sco.FAILED, p.sco(false, false, 6_000))
        p.select(Route.HEADSET)
        assertEquals(Route.HEADSET, p.decide().active)
        p.sco(true, false, 0)
        p.sco(true, false, 9_000)
        p.plug()
        p.plug(buds)
        assertEquals(Route.HEADSET, p.decide().active)
    }

    @Test
    fun scoDroppedByHeadsetTimesOutFromTheDrop() {
        val p = policy(buds, choice = Route.HEADSET)
        assertEquals(Sco.ON, p.sco(true, true, 1_000))
        assertEquals(Sco.CONNECTING, p.sco(true, false, 60_000))
        assertEquals(Sco.FAILED, p.sco(true, false, 65_000))
    }

    @Test
    fun phoneCallPausesTheScoTimer() {
        val p = policy(buds, choice = Route.HEADSET)
        p.sco(true, false, 0)
        p.sco(false, false, 3_000) // cuộc gọi điện thoại: CallAudio báo không cần SCO
        assertEquals(Sco.CONNECTING, p.sco(true, false, 100_000))
    }

    @Test
    fun monoHeadsetThatFailsFallsBackToSpeaker() {
        val p = policy(car)
        p.sco(true, false, 0)
        p.sco(true, false, 5_000)
        assertEquals(Route.SPEAKER, p.decide().active)
    }

    @Test
    fun toggleSwitchesHeadsetAndSpeakerKeepingTheChoice() {
        val p = policy(buds, choice = Route.HEADSET)
        assertEquals(Route.SPEAKER, p.toggleTarget())
        p.toggle()
        assertEquals(Route.SPEAKER, p.decide().active)
        p.toggle()
        assertEquals(Route.HEADSET, p.decide().active)
    }

    @Test
    fun toggleWithoutHeadsetUsesEarpiece() {
        val p = policy()
        p.toggle()
        assertEquals(Route.EARPIECE, p.decide().active)
        p.toggle()
        assertEquals(Route.SPEAKER, p.decide().active)
    }

    @Test
    fun parsesOnlyKnownMessages() {
        assertEquals(AudioMessage.Get, AudioMessage.parse("""{"type":"get"}"""))
        assertEquals(AudioMessage.Select(Route.HEADSET_PHONE_MIC), AudioMessage.parse("""{"type":"route","id":"headset-phone-mic"}"""))
        for (bad in listOf(null, "", "x", "[]", "{}", """{"type":1}""", """{"type":"route"}""", """{"type":"route","id":5}""", """{"type":"route","id":"HEADSET"}""", """{"type":"get","x":"${"a".repeat(300)}"}""")) {
            assertNull(bad, AudioMessage.parse(bad))
        }
    }
}
