package dev.screenshare.signaling;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Cấu hình đọc từ application.properties (prefix "signaling"). */
@ConfigurationProperties("signaling")
public record SignalingProperties(int maxViewers, int maxMessageBytes, List<String> allowedOrigins) {}
