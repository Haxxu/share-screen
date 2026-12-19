package dev.screenshare.signaling.voice;

import dev.screenshare.signaling.VoiceProperties;
import dev.screenshare.signaling.auth.SessionHandshakeInterceptor;
import dev.screenshare.signaling.ws.SignalingHandler.Incoming;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;

/**
 * Xử lý các tin "voice-*" mà SignalingHandler chuyển sang (giữ SignalingHandler gọn).
 *
 * V1a: mới có voice-servers (danh sách tĩnh từ config, chưa ai trong kênh). V1b sẽ thêm voice-join, sổ thành viên
 * (VoiceRegistry) và broadcast ngay tại đây; khi đó handler cần thêm cách gửi tin cho session khác.
 * Hiện chỉ cần trả về MỘT tin trả lời cho người gửi (hoặc null nếu không có gì để trả).
 */
@Component
public class VoiceHandler {

    private final VoiceProperties props;

    public VoiceHandler(VoiceProperties props) {
        this.props = props;
    }

    /** @return tin trả lời cho chính session này, hoặc null. */
    public Map<String, Object> handle(WebSocketSession session, Incoming msg) {
        // Danh tính chỉ lấy từ cookie lúc handshake. Khách (không cookie) không dùng voice được.
        if (session.getAttributes().get(SessionHandshakeInterceptor.ATTR_USERNAME) == null) {
            return error("AUTH_REQUIRED", "Cần đăng nhập");
        }
        return switch (msg.type()) {
            case "voice-servers" -> servers();
            default -> error("UNKNOWN_TYPE", "Không hỗ trợ type này");
        };
    }

    private Map<String, Object> servers() {
        List<Object> servers = new ArrayList<>();
        for (VoiceProperties.Server s : props.servers()) {
            List<Object> channels = new ArrayList<>();
            for (VoiceProperties.Channel c : s.channels()) {
                // members: V1b điền từ VoiceRegistry. Giờ luôn rỗng để client dựng UI trước.
                channels.add(Map.of("id", c.id(), "name", c.name(), "members", List.of()));
            }
            servers.add(Map.of("id", s.id(), "name", s.name(), "channels", channels));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "voice-servers");
        out.put("servers", servers);
        return out;
    }

    private static Map<String, Object> error(String code, String message) {
        return Map.of("type", "error", "code", code, "message", message);
    }
}
