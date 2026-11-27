package dev.screenshare.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.screenshare.signaling.auth.ShareAuth.Result;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class ShareAuthTest {

    /** Đồng hồ giả: test "khoá 5 phút" mà không phải chờ 5 phút thật. */
    static final class FakeClock extends Clock {
        Instant now = Instant.parse("2026-11-27T12:00:00Z");
        void advance(Duration d) { now = now.plus(d); }
        @Override public Instant instant() { return now; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
    }

    @Test
    void noPasswordConfiguredMeansOpen() {
        var auth = new ShareAuth(null, new FakeClock());
        assertThat(auth.enabled()).isFalse();
        assertThat(auth.check(null)).isEqualTo(Result.OK);
    }

    @Test
    void correctWrongAndMissingPassword() {
        var auth = new ShareAuth("bí-mật-123", new FakeClock());
        assertThat(auth.check("bí-mật-123")).isEqualTo(Result.OK);
        assertThat(auth.check("bí-mật-124")).isEqualTo(Result.WRONG);
        assertThat(auth.check("")).isEqualTo(Result.REQUIRED);
        assertThat(auth.check(null)).isEqualTo(Result.REQUIRED);
    }

    @Test
    void locksAfterTooManyFailuresThenUnlocks() {
        var clock = new FakeClock();
        var auth = new ShareAuth("secret", clock);
        for (int i = 1; i < ShareAuth.MAX_FAILURES; i++) {
            assertThat(auth.check("guess" + i)).isEqualTo(Result.WRONG);
        }
        assertThat(auth.check("guess-last")).isEqualTo(Result.LOCKED);
        // Đang khoá: kể cả mật khẩu ĐÚNG cũng bị từ chối (không cho kẻ đoán biết mình vừa đoán trúng)
        assertThat(auth.check("secret")).isEqualTo(Result.LOCKED);

        clock.advance(ShareAuth.LOCK.plusSeconds(1));
        assertThat(auth.check("secret")).isEqualTo(Result.OK);
    }

    @Test
    void oldFailuresOutsideWindowDoNotCount() {
        var clock = new FakeClock();
        var auth = new ShareAuth("secret", clock);
        for (int i = 0; i < ShareAuth.MAX_FAILURES - 1; i++) auth.check("wrong");
        clock.advance(ShareAuth.WINDOW.plusSeconds(1)); // các lần sai cũ đã "hết hạn"
        assertThat(auth.check("wrong")).isEqualTo(Result.WRONG);
    }
}
