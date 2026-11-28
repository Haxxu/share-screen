package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.SignalingProperties;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Hai cổng mật khẩu: người share (tạo phòng) và người xem (vào phòng). DÙNG CHUNG một mật khẩu
 * (signaling.share-password), theo yêu cầu: chỉ phải nhớ/gửi 1 mật khẩu. Đánh đổi: người xem biết mật khẩu
 * thì cũng tạo phòng được. Bộ đếm sai vẫn tách riêng cho từng cổng.
 */
@Configuration
public class AuthConfig {

    @Bean
    public PasswordGate shareGate(SignalingProperties props) {
        return new PasswordGate("trang Share", props.sharePassword(), Clock.systemUTC());
    }

    @Bean
    public PasswordGate viewGate(SignalingProperties props) {
        return new PasswordGate("người xem", props.sharePassword(), Clock.systemUTC());
    }
}
