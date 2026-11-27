package dev.screenshare.signaling;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Cấu hình đọc từ application.properties (prefix "signaling"). */
@ConfigurationProperties("signaling")
public record SignalingProperties(
        int maxViewers, int maxMessageBytes, List<String> allowedOrigins, Turn turn, String sharePassword) {

    // Chỉ được có MỘT constructor: record có 2 constructor thì Spring không biết dùng cái nào để bind
    // cấu hình → app không khởi động được (unit test vẫn pass vì không chạy Spring, bài học GĐ5).

    /**
     * Cloudflare Realtime TURN. Đặt qua biến môi trường hoặc file secrets.properties (KHÔNG commit):
     * SIGNALING_TURN_KEYID, SIGNALING_TURN_APITOKEN. Thiếu → chỉ dùng STUN.
     */
    public record Turn(String keyId, String apiToken, Duration ttl) {
        public boolean enabled() {
            return keyId != null && !keyId.isBlank() && apiToken != null && !apiToken.isBlank();
        }
    }
}
