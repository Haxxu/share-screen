package dev.screenshare.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.screenshare.signaling.VoiceProperties;
import dev.screenshare.signaling.auth.PasswordGateTest.FakeClock;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SessionTokensTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef-secret";

    private final FakeClock clock = new FakeClock();
    private final AccountStore accounts = new ConfigAccountStore(ConfigAccountStoreTest.props(
            Map.of("alice", ConfigAccountStoreTest.HASH, "bob", ConfigAccountStoreTest.HASH)));

    private SessionTokens tokens(String secret, AccountStore store) {
        return new SessionTokens(new VoiceProperties(Map.of(), secret, Duration.ofDays(30), true, 6, 3,
                Duration.ofSeconds(20), null, null, null), store, clock);
    }

    private static String b64(String s) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(s.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void validTokenReturnsUsername() {
        var t = tokens(SECRET, accounts);
        assertThat(t.verify(t.issue("alice"))).contains("alice");
    }

    @Test
    void tamperedPayloadIsRejected() {
        var t = tokens(SECRET, accounts);
        String token = t.issue("alice");
        String signature = token.substring(token.indexOf('.'));
        // Đổi alice → bob nhưng giữ chữ ký cũ: chữ ký không còn khớp payload.
        String forged = b64("bob|" + (clock.instant().getEpochSecond() + 999_999)) + signature;
        assertThat(t.verify(forged)).isEmpty();
    }

    @Test
    void tamperedSignatureIsRejected() {
        var t = tokens(SECRET, accounts);
        String token = t.issue("alice");
        char last = token.charAt(token.length() - 1);
        String bad = token.substring(0, token.length() - 1) + (last == 'A' ? 'B' : 'A');
        assertThat(t.verify(bad)).isEmpty();
    }

    @Test
    void expiredTokenIsRejected() {
        var t = tokens(SECRET, accounts);
        String token = t.issue("alice");
        clock.advance(Duration.ofDays(30).plusSeconds(1));
        assertThat(t.verify(token)).isEmpty();
    }

    @Test
    void tokenOfRemovedAccountIsRejected() {
        var t = tokens(SECRET, accounts);
        String token = t.issue("bob");
        var withoutBob = new ConfigAccountStore(ConfigAccountStoreTest.props(Map.of("alice", ConfigAccountStoreTest.HASH)));
        assertThat(tokens(SECRET, withoutBob).verify(token)).isEmpty();
    }

    @Test
    void tokenSignedWithAnotherSecretIsRejected() {
        String token = tokens(SECRET, accounts).issue("alice");
        assertThat(tokens(SECRET + "-rotated", accounts).verify(token)).isEmpty();
    }

    @Test
    void garbageIsRejectedWithoutThrowing() {
        var t = tokens(SECRET, accounts);
        for (String bad : new String[] {null, "", ".", "abc", "abc.", ".abc", "!!!.???", "a.b.c", b64("alice|x") + ".AAAA"}) {
            assertThat(t.verify(bad)).as("token %s", bad).isEmpty();
        }
    }

    @Test
    void blankSecretGeneratesRandomOneSoTokensDoNotCrossInstances() {
        var one = tokens("", accounts);
        var two = tokens(null, accounts);
        assertThat(one.verify(one.issue("alice"))).contains("alice");
        assertThat(two.verify(one.issue("alice"))).isEmpty();
    }

    @Test
    void shortSecretFailsStartup() {
        assertThatThrownBy(() -> tokens("too-short", accounts)).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("32");
    }
}
