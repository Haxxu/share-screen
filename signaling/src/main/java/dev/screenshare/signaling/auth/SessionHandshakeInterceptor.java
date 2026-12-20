package dev.screenshare.signaling.auth;

import jakarta.servlet.http.Cookie;
import java.util.Map;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

/**
 * Đọc cookie đăng nhập lúc nâng cấp lên WebSocket và gắn username vào session. Danh tính luôn lấy từ đây,
 * KHÔNG BAO GIỜ từ nội dung tin nhắn (client nói dối được).
 *
 * Không có cookie / cookie sai vẫn cho kết nối: người xem /view là khách, không có tài khoản. Các tin voice-*
 * của khách bị VoiceHandler từ chối bằng AUTH_REQUIRED.
 */
@Component
public class SessionHandshakeInterceptor implements HandshakeInterceptor {

    public static final String ATTR_USERNAME = "username";

    private final SessionTokens tokens;

    public SessionHandshakeInterceptor(SessionTokens tokens) {
        this.tokens = tokens;
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler,
            Map<String, Object> attributes) {
        if (request instanceof ServletServerHttpRequest servlet) {
            Cookie[] cookies = servlet.getServletRequest().getCookies();
            if (cookies != null) {
                for (Cookie c : cookies) {
                    if (AuthController.SESSION_COOKIE.equals(c.getName())) {
                        tokens.verify(c.getValue()).ifPresent(user -> attributes.put(ATTR_USERNAME, user));
                        break;
                    }
                }
            }
        }
        return true;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler,
            Exception exception) {}
}
