package dev.screenshare.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;

import dev.screenshare.signaling.auth.PasswordGateTest.FakeClock;
import java.time.Duration;
import org.junit.jupiter.api.Test;

class FailureLimiterTest {

    private static final String A = "1.1.1.1";
    private static final String B = "2.2.2.2";

    @Test
    void locksAfterTenFailuresAndUnlocksAfterFiveMinutes() {
        var clock = new FakeClock();
        var limiter = new FailureLimiter(clock);
        for (int i = 1; i < FailureLimiter.MAX_FAILURES; i++) {
            assertThat(limiter.recordFailure(A)).isEqualTo(i);
            assertThat(limiter.isLocked(A)).isFalse();
        }
        assertThat(limiter.recordFailure(A)).isEqualTo(FailureLimiter.MAX_FAILURES);
        assertThat(limiter.isLocked(A)).isTrue();

        clock.advance(FailureLimiter.LOCK.minusSeconds(1));
        assertThat(limiter.isLocked(A)).isTrue();
        clock.advance(Duration.ofSeconds(2));
        assertThat(limiter.isLocked(A)).isFalse();
    }

    @Test
    void lockOfOneClientDoesNotAffectAnother() {
        var limiter = new FailureLimiter(new FakeClock());
        for (int i = 0; i < FailureLimiter.MAX_FAILURES; i++) limiter.recordFailure(A);
        assertThat(limiter.isLocked(A)).isTrue();
        assertThat(limiter.isLocked(B)).isFalse();
    }

    @Test
    void oldFailuresFallOutOfTheWindow() {
        var clock = new FakeClock();
        var limiter = new FailureLimiter(clock);
        for (int i = 0; i < FailureLimiter.MAX_FAILURES - 1; i++) limiter.recordFailure(A);
        clock.advance(FailureLimiter.WINDOW.plusSeconds(1));
        assertThat(limiter.recordFailure(A)).isEqualTo(1);
        assertThat(limiter.isLocked(A)).isFalse();
    }

    @Test
    void successResetsTheCounter() {
        var limiter = new FailureLimiter(new FakeClock());
        for (int i = 0; i < FailureLimiter.MAX_FAILURES - 1; i++) limiter.recordFailure(A);
        limiter.reset(A);
        assertThat(limiter.recordFailure(A)).isEqualTo(1);
    }
}
