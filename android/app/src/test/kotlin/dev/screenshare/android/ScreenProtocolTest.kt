package dev.screenshare.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScreenProtocolTest {
    private fun parse(json: String) = ScreenProtocol.parse(json.replace('\'', '"'))

    @Test
    fun capture() {
        assertEquals(PageMessage.Hello, parse("{'type':'hello'}"))
        assertEquals(PageMessage.CaptureStop, parse("{'type':'capture-stop'}"))
        assertEquals(PageMessage.CaptureStart(Quality(720, 30, false)), parse("{'type':'capture-start','shortSide':720,'fps':30,'mode':'detail'}"))
        assertEquals(PageMessage.CaptureQuality(Quality(1080, 60, true)), parse("{'type':'capture-quality','shortSide':1080,'fps':60,'mode':'motion'}"))
    }

    @Test
    fun peers() {
        val open = parse(
            "{'type':'peer-open','id':'an_1:3','codec':'H264','iceServers':[{'urls':['stun:a.example:3478','http://evil']}," +
                "{'urls':'turns:b.example:5349?transport=tcp','username':'u','credential':'c'}],'limits':{'maxBitrate':1500000,'maxFps':30,'scaleDownBy':1.5,'active':false}}",
        ) as PageMessage.PeerOpen
        assertEquals("an_1:3", open.id)
        assertEquals("H264", open.codec)
        assertEquals(Limits(1_500_000, 30, 1.5, false), open.limits)
        assertEquals(
            listOf(IceServerSpec(listOf("stun:a.example:3478"), "", ""), IceServerSpec(listOf("turns:b.example:5349?transport=tcp"), "u", "c")),
            open.iceServers,
        )
        val bare = parse("{'type':'peer-open','id':'a:1','iceServers':[]}") as PageMessage.PeerOpen
        assertEquals("auto", bare.codec)
        assertEquals(Limits(), bare.limits)
        assertEquals(PageMessage.PeerOffer("a:1", false), parse("{'type':'peer-offer','id':'a:1'}"))
        assertEquals(PageMessage.PeerOffer("a:1", true), parse("{'type':'peer-offer','id':'a:1','iceRestart':true}"))
        assertEquals(
            PageMessage.PeerCandidate("a:1", CandidateSpec("candidate:1 1 udp 1 1.2.3.4 5 typ host", "0", 0)),
            parse("{'type':'peer-candidate','id':'a:1','candidate':{'candidate':'candidate:1 1 udp 1 1.2.3.4 5 typ host','sdpMid':'0','sdpMLineIndex':0}}"),
        )
        assertEquals(PageMessage.PeerClose("a:1"), parse("{'type':'peer-close','id':'a:1'}"))
        assertEquals(PageMessage.PeerStats("a:1"), parse("{'type':'peer-stats','id':'a:1'}"))
    }

    @Test
    fun rejectsBadInput() {
        for (json in listOf(
            "", "not json", "[]", "null", "{}", "{'type':5}", "{'type':'eval'}",
            "{'type':'capture-start','shortSide':'720','fps':30,'mode':'detail'}",
            "{'type':'capture-start','shortSide':100000,'fps':30,'mode':'detail'}",
            "{'type':'capture-start','shortSide':720,'fps':0,'mode':'detail'}",
            "{'type':'capture-start','shortSide':720,'fps':30,'mode':'x'}",
            "{'type':'peer-close','id':'a'}", "{'type':'peer-close','id':'a:x'}", "{'type':'peer-close','id':'a b:1'}",
            "{'type':'peer-close','id':7}",
            "{'type':'peer-open','id':'a:1'}",
            "{'type':'peer-open','id':'a:1','iceServers':[1]}",
            "{'type':'peer-open','id':'a:1','iceServers':[],'codec':'H265'}",
            "{'type':'peer-limits','id':'a:1'}",
            "{'type':'peer-limits','id':'a:1','limits':{'scaleDownBy':0.5}}",
            "{'type':'peer-limits','id':'a:1','limits':{'maxBitrate':-1}}",
            "{'type':'peer-limits','id':'a:1','limits':{'active':'yes'}}",
            "{'type':'peer-answer','id':'a:1'}",
            "{'type':'peer-candidate','id':'a:1','candidate':'x'}",
        )) {
            assertNull(json, parse(json))
        }
        assertNull(ScreenProtocol.parse(null))
        assertNull(ScreenProtocol.parse("{\"type\":\"hello\",\"x\":\"" + "a".repeat(ScreenProtocol.MAX_MESSAGE) + "\"}"))
        assertNull(ScreenProtocol.parse("{\"a\":" + "[".repeat(100_000)))
        assertNull(parse("{'type':'peer-answer','id':'a:1','sdp':'" + "v".repeat(70_000) + "'}"))
    }
}
