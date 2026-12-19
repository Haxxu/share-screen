package dev.screenshare.signaling.ws;

import dev.screenshare.signaling.SignalingProperties;
import dev.screenshare.signaling.auth.SessionHandshakeInterceptor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.standard.ServletServerContainerFactoryBean;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final SignalingHandler handler;
    private final SignalingProperties props;
    private final SessionHandshakeInterceptor sessionInterceptor;

    public WebSocketConfig(SignalingHandler handler, SignalingProperties props,
            SessionHandshakeInterceptor sessionInterceptor) {
        this.sessionInterceptor = sessionInterceptor;
        this.handler = handler;
        this.props = props;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, "/ws")
                // Gắn username (nếu có cookie hợp lệ) vào session. Khách không cookie vẫn vào được.
                .addInterceptors(sessionInterceptor)
                // Trình duyệt luôn gửi header Origin khi mở WebSocket. Không kiểm tra thì một trang lạ
                // bất kỳ cũng mở được WebSocket tới server này (Cross-Site WebSocket Hijacking).
                .setAllowedOriginPatterns(props.allowedOrigins().toArray(String[]::new));
    }

    /** Giới hạn kích thước tin ở tầng container: tin vượt quá → đóng kết nối (1009), handler không phải đọc. */
    @Bean
    public ServletServerContainerFactoryBean webSocketContainer() {
        ServletServerContainerFactoryBean container = new ServletServerContainerFactoryBean();
        container.setMaxTextMessageBufferSize(props.maxMessageBytes());
        container.setMaxBinaryMessageBufferSize(1024);
        return container;
    }
}
