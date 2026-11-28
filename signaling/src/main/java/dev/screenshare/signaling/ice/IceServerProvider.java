package dev.screenshare.signaling.ice;

import dev.screenshare.signaling.SignalingProperties;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Cấp danh sách ICE server (STUN + TURN) cho trình duyệt.
 *
 * Vì sao server cấp mà không ghi sẵn trong Angular: TURN chuyển tiếp video và Cloudflare TÍNH TIỀN theo GB.
 * Nếu API token nằm trong code Angular, ai mở DevTools cũng lấy được và dùng TURN của bạn miễn phí.
 * Nên: token chỉ nằm ở server; trình duyệt chỉ nhận credential NGẮN HẠN (ttl), hết hạn là vô dụng.
 */
@Component
public class IceServerProvider {

    private static final Logger log = LoggerFactory.getLogger(IceServerProvider.class);
    private static final String API = "https://rtc.live.cloudflare.com/v1/turn/keys/{keyId}/credentials/generate-ice-servers";

    private final SignalingProperties.Turn turn;
    private final ObjectMapper json;
    private final JsonNode stunOnly;
    private final RestClient http;

    public IceServerProvider(SignalingProperties props, ObjectMapper json) {
        this.turn = props.turn();
        this.json = json;
        this.stunOnly = json.valueToTree(new Object[] {
            Map.of("urls", new String[] {"stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"})
        });
        // Timeout ngắn: hàm này chạy ngay trên luồng xử lý WebSocket, Cloudflare chậm thì người dùng phải đợi.
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(3));
        this.http = RestClient.builder().requestFactory(factory).build();

        log.info("TURN: {}", turn != null && turn.enabled() ? "Cloudflare (ttl " + ttl().toMinutes() + " min)" : "off, STUN only");
    }

    /** Luôn trả về một mảng iceServers dùng được. TURN lỗi → chỉ STUN (vẫn chạy được khi P2P thông). */
    public JsonNode iceServers() {
        if (turn == null || !turn.enabled()) {
            return stunOnly;
        }
        try {
            String body = http.post()
                    .uri(API, turn.keyId())
                    .header("Authorization", "Bearer " + turn.apiToken())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("ttl", ttl().toSeconds()))
                    .retrieve()
                    .body(String.class);
            JsonNode servers = json.readTree(body).path("iceServers");
            if (servers.isArray() && !servers.isEmpty()) {
                return servers;
            }
            log.warn("TURN: response has no iceServers");
        } catch (Exception e) {
            // Chỉ log tên lỗi: message có thể chứa URL/header, không để lộ token ra log.
            log.warn("TURN: could not get credentials ({}), falling back to STUN", e.getClass().getSimpleName());
        }
        return stunOnly;
    }

    private Duration ttl() {
        return turn.ttl() != null ? turn.ttl() : Duration.ofHours(4);
    }
}
