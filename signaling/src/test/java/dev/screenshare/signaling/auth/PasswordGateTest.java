package dev.screenshare.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.screenshare.signaling.auth.PasswordGate.Result;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class PasswordGateTest {

    /** Đồng hồ giả: test "khoá 5 phút" mà không phải chờ 5 phút thật. */
    static final class FakeClock extends Clock {
        Instant now = Instant.parse("2026-11-28T12:00:00Z");
        void advance(Duration d) { now = now.plus(d); }
        @Override public Instant instant() { return now; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
    }

    private static final String FRIEND = "1.2.3.4";
    private static final String BOT = "9.9.9.9";

    @Test
    void noPasswordConfiguredMeansOpen() {
        var gate = new PasswordGate("test", null, new FakeClock());
        assertThat(gate.enabled()).isFalse();
        assertThat(gate.check(null, FRIEND)).isEqualTo(Result.OK);
    }

    @Test
    void correctWrongAndMissingPassword() {
        var gate = new PasswordGate("test", "bí-mật-123", new FakeClock());
        assertThat(gate.check("bí-mật-123", FRIEND)).isEqualTo(Result.OK);
        assertThat(gate.check("bí-mật-124", FRIEND)).isEqualTo(Result.WRONG);
        assertThat(gate.check("", FRIEND)).isEqualTo(Result.REQUIRED);
        assertThat(gate.check(null, FRIEND)).isEqualTo(Result.REQUIRED);
    }

    /** Bản cũ đếm chung toàn server: bot sai 10 lần là khoá luôn bạn bè. Giờ chỉ bot bị khoá. */
    @Test
    void botGuessingDoesNotLockOutFriend() {
        var gate = new PasswordGate("test", "secret", new FakeClock());
        for (int i = 1; i < PasswordGate.MAX_FAILURES; i++) {
            assertThat(gate.check("guess" + i, BOT)).isEqualTo(Result.WRONG);
        }
        assertThat(gate.check("guess-last", BOT)).isEqualTo(Result.LOCKED);
        // Đang khoá: kể cả mật khẩu ĐÚNG cũng bị từ chối (không cho kẻ đoán biết mình vừa trúng)
        assertThat(gate.check("secret", BOT)).isEqualTo(Result.LOCKED);
        // Bạn bè ở IP khác vẫn vào bình thường
        assertThat(gate.check("secret", FRIEND)).isEqualTo(Result.OK);
    }

    @Test
    void lockExpires() {
        var clock = new FakeClock();
        var gate = new PasswordGate("test", "secret", clock);
        for (int i = 0; i < PasswordGate.MAX_FAILURES; i++) gate.check("wrong", BOT);
        assertThat(gate.check("secret", BOT)).isEqualTo(Result.LOCKED);
        clock.advance(PasswordGate.LOCK.plusSeconds(1));
        assertThat(gate.check("secret", BOT)).isEqualTo(Result.OK);
    }

    @Test
    void oldFailuresOutsideWindowDoNotCount() {
        var clock = new FakeClock();
        var gate = new PasswordGate("test", "secret", clock);
        for (int i = 0; i < PasswordGate.MAX_FAILURES - 1; i++) gate.check("wrong", BOT);
        clock.advance(PasswordGate.WINDOW.plusSeconds(1));
        assertThat(gate.check("wrong", BOT)).isEqualTo(Result.WRONG);
    }
}
