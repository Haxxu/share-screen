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
 * @param admins        username được phép Kick (phải có trong users; mặc định rỗng)
 * @param profilesFile  file JSON lưu tên hiển thị (VD18), tương đối so với thư mục chạy
 * @param maxMembers   số người tối đa trong một kênh (full-mesh P2P: quá ~6 người là upload/CPU không kham nổi)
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
        List<Server> servers,
        List<String> admins,
        @DefaultValue("data/profiles.json") String profilesFile) {

    // Chỉ được có MỘT constructor (bài học ở SignalingProperties): 2 constructor thì Spring không biết dùng cái nào.

    public VoiceProperties {
        users = users == null ? Map.of() : users;
        servers = servers == null ? List.of() : servers;
        admins = admins == null ? List.of() : admins;
        profilesFile = profilesFile == null || profilesFile.isBlank() ? "data/profiles.json" : profilesFile;
        // Admin gõ sai tên thì phải biết ngay lúc khởi động, không phải đến khi cần Kick mới thấy không có tác dụng.
        for (String a : admins) {
            if (!users.containsKey(a)) {
                throw new IllegalStateException("voice.admins: '" + a + "' không có trong voice.users");
            }
        }
    }

    public record Server(String id, String name, List<Channel> channels) {
        public Server {
            channels = channels == null ? List.of() : channels;
        }
    }

    public record Channel(String id, String name) {}
}
