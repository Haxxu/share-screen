package dev.screenshare.signaling;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Cấu hình tính năng voice channel (prefix "voice"). Xem docs/VOICE.md.
 *
 * @param users         username → BCrypt hash, đặt trong signaling/secrets.properties (voice.users.alice=$2a$...)
 * @param sessionSecret khoá ký cookie đăng nhập (≥ 32 ký tự). Để trống → sinh ngẫu nhiên mỗi lần chạy
 *                      (restart là mọi người phải đăng nhập lại)
 * @param cookieSecure  cookie chỉ đi qua HTTPS. Chỉ tắt khi thử local qua http://localhost
 * @param maxMembers    số người tối đa trong một kênh (full-mesh P2P: quá ~6 người là upload/CPU không kham nổi)
 */
@ConfigurationProperties("voice")
public record VoiceProperties(
        Map<String, String> users,
        String sessionSecret,
        @DefaultValue("30d") Duration sessionTtl,
        @DefaultValue("true") boolean cookieSecure,
        @DefaultValue("6") int maxMembers,
        @DefaultValue("3") int maxStreamWatchers,
        @DefaultValue("20s") Duration memberGrace,
        List<Server> servers) {

    // Chỉ được có MỘT constructor (bài học ở SignalingProperties): 2 constructor thì Spring không biết dùng cái nào.

    public VoiceProperties {
        users = users == null ? Map.of() : users;
        servers = servers == null ? List.of() : servers;
    }

    public record Server(String id, String name, List<Channel> channels) {
        public Server {
            channels = channels == null ? List.of() : channels;
        }
    }

    public record Channel(String id, String name) {}
}
