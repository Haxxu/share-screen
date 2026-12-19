package dev.screenshare.signaling.wire;

import java.io.IOException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.ObjectMapper;

/**
 * Cách DUY NHẤT để gửi tin vào một WebSocket. Nhiều luồng có thể gửi vào cùng 1 session (handler của người khác,
 * luồng hẹn giờ grace, luồng push), mà WebSocketSession gốc không cho 2 luồng cùng sendMessage →
 * luôn đi qua bản ConcurrentWebSocketSessionDecorator mà SignalingHandler đã gắn vào attribute.
 */
@Component
public class SessionSender {

    private static final Logger log = LoggerFactory.getLogger(SessionSender.class);

    /** Attribute chứa bản decorator thread-safe của session (SignalingHandler gắn lúc kết nối). */
    public static final String ATTR_SAFE = "safe";

    private final ObjectMapper json;

    public SessionSender(ObjectMapper json) {
        this.json = json;
    }

    /** Luôn trả về bản đã bọc (thread-safe), dù Spring đưa vào session gốc. */
    public static WebSocketSession safe(WebSocketSession raw) {
        Object safe = raw.getAttributes().get(ATTR_SAFE);
        return safe instanceof WebSocketSession s ? s : raw;
    }

    public void send(WebSocketSession session, Map<String, ?> payload) throws IOException {
        WebSocketSession target = safe(session);
        if (target.isOpen()) {
            target.sendMessage(new TextMessage(json.writeValueAsString(payload)));
        }
    }

    public void sendQuietly(WebSocketSession session, Map<String, ?> payload) {
        try {
            send(session, payload);
        } catch (IOException | IllegalStateException e) {
            log.debug("send failed: {}", e.toString());
        }
    }

    public void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            safe(session).close(status);
        } catch (IOException ignored) {
            // đã đóng rồi
        }
    }
}
