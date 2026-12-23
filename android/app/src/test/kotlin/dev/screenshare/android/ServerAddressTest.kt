package dev.screenshare.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {
    private fun release(input: String) = ServerAddress.normalize(input, allowHttpLocalhost = false)
    private fun debug(input: String) = ServerAddress.normalize(input, allowHttpLocalhost = true)

    @Test
    fun normalizesToHttpsOrigin() {
        assertEquals("https://example.com", release("example.com"))
        assertEquals("https://example.com", release("  example.com/  "))
        assertEquals("https://example.com", release("https://example.com/app"))
        assertEquals("https://example.com", release("HTTPS://Example.COM/App?x=1#y"))
        assertEquals("https://example.com", release("https://example.com:443/"))
        assertEquals("https://example.com:8443", release("example.com:8443/app"))
        assertEquals("https://[::1]:8443", release("https://[::1]:8443/"))
    }

    @Test
    fun rejectsBadInput() {
        for (input in listOf(
            "", "   ", "https://", "ftp://example.com", "javascript://example.com", "file:///etc/hosts",
            "user@example.com", "https://user:pw@example.com", "https://example.com@evil.com",
            "exa mple.com", "https://example.com:0", "https://example.com:70000", "https://example.com:abc",
            "https://exa%6dple.com", "https://.example.com", "https://\u212A.example.com",
        )) {
            assertNull(input, release(input))
        }
    }

    @Test
    fun httpOnlyForLocalhostInDebug() {
        assertNull(release("http://example.com"))
        assertNull(release("http://localhost:47099"))
        assertNull(debug("http://example.com"))
        assertNull(debug("http://localhost.evil.com"))
        assertNull(debug("http://127.0.0.1:47099"))
        assertEquals("http://localhost:47099", debug("http://localhost:47099/app"))
        assertEquals("http://localhost", debug("http://LOCALHOST:80/"))
    }

    @Test
    fun originMatching() {
        val origin = "https://example.com"
        assertTrue(ServerAddress.isSameOrigin("https://example.com", origin))
        assertTrue(ServerAddress.isSameOrigin("https://example.com/", origin))
        assertTrue(ServerAddress.isSameOrigin("https://EXAMPLE.com:443/app?a=b|c", origin))
        for (url in listOf(
            "https://example.com.evil.com/", "https://evilexample.com/", "https://sub.example.com/",
            "http://example.com/", "https://example.com:8443/", "https://example.com@evil.com/",
            "https://user@example.com/", "https://evil.com/https://example.com", "https://evil.com?u=https://example.com",
            "https://evil.com\\@example.com/", "https://example.com./", "intent://example.com", "data:text/html,x",
            "about:blank", "blob:https://example.com/abc",
        )) {
            assertFalse(url, ServerAddress.isSameOrigin(url, origin))
        }
        assertFalse(ServerAddress.isSameOrigin("http://localhost:47100/", "http://localhost:47099"))
    }
}
