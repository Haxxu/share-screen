package dev.screenshare.signaling.ws;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Log không được chứa IP đầy đủ (dữ liệu cá nhân). */
class MaskIpTest {
    @Test
    void masksIpv4AndIpv6() {
        assertThat(SignalingHandler.maskIp("113.161.42.7")).isEqualTo("113.161.x.x");
        assertThat(SignalingHandler.maskIp("2402:800:63b7:a8ab::1")).isEqualTo("2402:800:…");
        assertThat(SignalingHandler.maskIp(null)).isEqualTo("unknown");
    }
}
