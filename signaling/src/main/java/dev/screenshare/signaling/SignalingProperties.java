package dev.screenshare.signaling;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Cấu hình đọc từ application.properties (prefix "signaling"). */
@ConfigurationProperties("signaling")
public record SignalingProperties(int maxViewers, int maxMessageBytes, List<String> allowedOrigins, Turn turn) {

    /**
     * Cloudflare Realtime TURN. Đặt qua biến môi trường hoặc file secrets.properties (KHÔNG commit):
     * SIGNALING_TURN_KEY_ID, SIGNALING_TURN_API_TOKEN. Thiếu → chỉ dùng STUN.
     */
    public record Turn(String keyId, String apiToken, Duration ttl) {
        public boolean enabled() {
            return keyId != null && !keyId.isBlank() && apiToken != null && !apiToken.isBlank();
        }
    }
}
