package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.SignalingProperties;
import dev.screenshare.signaling.VoiceProperties;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Hai cổng mật khẩu: người share (tạo phòng) và người xem (vào phòng). DÙNG CHUNG một mật khẩu
 * (signaling.share-password), theo yêu cầu: chỉ phải nhớ/gửi 1 mật khẩu. Đánh đổi: người xem biết mật khẩu
 * thì cũng tạo phòng được. Bộ đếm sai vẫn tách riêng cho từng cổng.
 *
 * Thêm phần đăng nhập voice: token phiên (HMAC) và bộ chống đoán mật khẩu cho /api/login.
 */
@Configuration
public class AuthConfig {

    @Bean
    public PasswordGate shareGate(SignalingProperties props) {
        return new PasswordGate("share", props.sharePassword(), Clock.systemUTC());
    }

    @Bean
    public PasswordGate viewGate(SignalingProperties props) {
        return new PasswordGate("viewer", props.sharePassword(), Clock.systemUTC());
    }

    @Bean
    public Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    public SessionTokens sessionTokens(VoiceProperties props, AccountStore accounts, Clock clock) {
        return new SessionTokens(props, accounts, clock);
    }

    /** Bộ đếm riêng cho /api/login: sai ở trang đăng nhập không khoá nhầm cổng mật khẩu share/view. */
    @Bean
    public FailureLimiter loginLimiter(Clock clock) {
        return new FailureLimiter(clock);
    }
}
