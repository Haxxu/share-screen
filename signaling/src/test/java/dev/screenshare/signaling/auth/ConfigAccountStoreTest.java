package dev.screenshare.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.screenshare.signaling.VoiceProperties;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

class ConfigAccountStoreTest {

    static final String HASH = new BCryptPasswordEncoder().encode("correct horse");

    static VoiceProperties props(Map<String, String> users) {
        return new VoiceProperties(users, "", Duration.ofDays(30), true, 6, 3, Duration.ofSeconds(20), null, null, null);
    }

    @Test
    void verifyAcceptsRightPasswordRejectsWrongAndUnknown() {
        var store = new ConfigAccountStore(props(Map.of("alice", HASH)));
        assertThat(store.verify("alice", "correct horse")).isTrue();
        assertThat(store.verify("alice", "wrong")).isFalse();
        assertThat(store.verify("bob", "correct horse")).isFalse();
        assertThat(store.verify(null, "x")).isFalse();
        assertThat(store.verify("alice", null)).isFalse();
    }

    /** Mật khẩu > 72 byte: phải trả sai (→ 401), không được ném lỗi (→ 500). */
    @Test
    void overlongPasswordIsRejectedNotThrown() {
        var store = new ConfigAccountStore(props(Map.of("alice", HASH)));
        String longPw = "correct horse" + "x".repeat(200);
        assertThat(store.verify("alice", longPw)).isFalse();
        assertThat(store.verify("bob", longPw)).isFalse();
        assertThat(store.verify("alice", "correct horse")).isTrue();
    }

    @Test
    void existsOnlyForConfiguredUsers() {
        var store = new ConfigAccountStore(props(Map.of("alice", HASH)));
        assertThat(store.exists("alice")).isTrue();
        assertThat(store.exists("bob")).isFalse();
        assertThat(store.exists(null)).isFalse();
    }

    @Test
    void badUsernameFailsStartup() {
        for (String bad : new String[] {"a", "Alice", "has space", "toolongusername_over_20_chars", "a-b"}) {
            assertThatThrownBy(() -> new ConfigAccountStore(props(Map.of(bad, HASH))))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("voice.users." + bad);
        }
    }

    @Test
    void badHashFailsStartup() {
        assertThatThrownBy(() -> new ConfigAccountStore(props(Map.of("alice", "plaintext"))))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("BCrypt");
        assertThatThrownBy(() -> new ConfigAccountStore(props(Map.of("alice", ""))))
                .isInstanceOf(IllegalStateException.class);
    }
}
