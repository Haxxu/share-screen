package dev.screenshare.signaling.ws;

import dev.screenshare.signaling.SignalingProperties;
import dev.screenshare.signaling.auth.ShareAuth;
import dev.screenshare.signaling.ice.IceServerProvider;
import dev.screenshare.signaling.room.Room;
import dev.screenshare.signaling.room.RoomRegistry;
import dev.screenshare.signaling.room.RoomRegistry.JoinResult;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Signaling: chỉ CHUYỂN TIẾP tin giữa sharer và viewer (control plane).
 * Video không bao giờ đi qua đây (DESIGN #18). Protocol: DESIGN §5.
 */
@Component
public class SignalingHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(SignalingHandler.class);

    /** Mã đóng riêng của app (4000–4999): tab này bị tab mới của cùng người xem thay thế. */
    static final CloseStatus REPLACED = new CloseStatus(4001, "replaced");
    /** Sai mật khẩu quá nhiều lần trên cùng một kết nối. */
    static final CloseStatus TOO_MANY_ATTEMPTS = new CloseStatus(4003, "too many attempts");
    private static final int MAX_ATTEMPTS_PER_SESSION = 3;

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");

    // Thuộc tính lưu trên từng session
    private static final String ATTR_SAFE = "safe";
    private static final String ATTR_ROLE = "role";
    private static final String ATTR_ROOM = "room";
    private static final String ATTR_VIEWER = "viewerId";
    private static final String ATTR_ATTEMPTS = "authAttempts";

    private final RoomRegistry rooms;
    private final IceServerProvider ice;
    private final ShareAuth auth;
    private final ObjectMapper json;
    private final int maxMessageBytes;

    public SignalingHandler(RoomRegistry rooms, IceServerProvider ice, ShareAuth auth, ObjectMapper json, SignalingProperties props) {
        this.rooms = rooms;
        this.ice = ice;
        this.auth = auth;
        this.json = json;
        this.maxMessageBytes = props.maxMessageBytes();
    }

    /** Tin client gửi lên. Field nào không dùng thì null. */
    record Incoming(String type, String code, String viewerId, String to, String password, JsonNode data) {}

    @Override
    public void afterConnectionEstablished(WebSocketSession raw) {
        // WebSocketSession KHÔNG cho phép 2 luồng cùng sendMessage (sẽ ném IllegalStateException).
        // Ở đây nhiều luồng có thể gửi vào cùng 1 session (vd: sharer + server cùng gửi cho viewer),
        // nên bọc bằng decorator: nó xếp hàng các tin và gửi lần lượt.
        // Giới hạn: gửi quá 5 s hoặc hàng đợi quá 512 KB (client quá chậm) → đóng session.
        raw.getAttributes().put(ATTR_SAFE, new ConcurrentWebSocketSessionDecorator(raw, 5_000, 512 * 1024));
    }

    @Override
    protected void handleTextMessage(WebSocketSession raw, TextMessage message) throws IOException {
        WebSocketSession session = safe(raw);
        if (message.getPayloadLength() > maxMessageBytes) {
            sendError(session, "TOO_LARGE", "Tin quá lớn");
            return;
        }

        Incoming msg;
        try {
            msg = json.readValue(message.getPayload(), Incoming.class);
        } catch (JacksonException e) {
            sendError(session, "BAD_JSON", "Không đọc được JSON");
            return;
        }
        if (msg.type() == null) {
            sendError(session, "BAD_MESSAGE", "Thiếu type");
            return;
        }

        switch (msg.type()) {
            // Keepalive: giữ WebSocket không bị proxy/tunnel đóng vì "rảnh" (xem signaling.service.ts).
            case "ping" -> send(session, Map.of("type", "pong"));
            case "create-room" -> createRoom(session, msg);
            case "join-room" -> joinRoom(session, msg);
            case "offer", "answer", "ice-candidate" -> relay(session, msg);
            case "stream-started" -> setStreamState(session, Room.State.LIVE, "stream-started");
            case "stream-stopped" -> setStreamState(session, Room.State.WAITING, "stream-stopped");
            default -> sendError(session, "UNKNOWN_TYPE", "Không hỗ trợ type này");
        }
    }

    private void createRoom(WebSocketSession session, Incoming msg) throws IOException {
        // Idempotent (DESIGN #14): session này đã có phòng thì trả lại phòng cũ, không tạo thêm.
        Object existing = session.getAttributes().get(ATTR_ROOM);
        if (existing != null) {
            send(session, Map.of("type", "room-created", "code", existing, "iceServers", ice.iceServers()));
            return;
        }
        if (session.getAttributes().get(ATTR_ROLE) != null) {
            sendError(session, "BAD_ROLE", "Session này đã là viewer");
            return;
        }
        if (!authorize(session, msg.password())) {
            return;
        }
        Room room = rooms.create(session);
        session.getAttributes().put(ATTR_ROLE, "sharer");
        session.getAttributes().put(ATTR_ROOM, room.code());
        log.info("room {} created (rooms={})", mask(room.code()), rooms.size());
        // Credential TURN chỉ cấp cho người ĐÃ có phòng hợp lệ (sharer tạo phòng, viewer có đúng mã).
        send(session, Map.of("type", "room-created", "code", room.code(), "iceServers", ice.iceServers()));
    }

    /** Kiểm tra mật khẩu Share (GĐ5). Sai quá 3 lần trên 1 kết nối → ngắt kết nối. */
    private boolean authorize(WebSocketSession session, String password) throws IOException {
        switch (auth.check(password)) {
            case OK -> {
                return true;
            }
            case REQUIRED -> sendError(session, "AUTH_REQUIRED", "Cần mật khẩu để tạo phòng");
            case LOCKED -> sendError(session, "AUTH_LOCKED", "Sai quá nhiều lần, thử lại sau 5 phút");
            case WRONG -> {
                int attempts = (int) session.getAttributes().merge(ATTR_ATTEMPTS, 1, (a, b) -> (int) a + (int) b);
                sendError(session, "AUTH_FAILED", "Sai mật khẩu");
                if (attempts >= MAX_ATTEMPTS_PER_SESSION) {
                    closeQuietly(session, TOO_MANY_ATTEMPTS);
                }
            }
        }
        return false;
    }

    private void joinRoom(WebSocketSession session, Incoming msg) throws IOException {
        if (session.getAttributes().get(ATTR_ROLE) != null) {
            sendError(session, "BAD_ROLE", "Session này đã ở trong phòng");
            return;
        }
        if (!isId(msg.code()) || !isId(msg.viewerId())) {
            sendError(session, "BAD_MESSAGE", "code/viewerId không hợp lệ");
            return;
        }

        switch (rooms.join(msg.code(), msg.viewerId(), session)) {
            case JoinResult.NotFound nf -> sendError(session, "ROOM_NOT_FOUND", "Phòng không tồn tại hoặc đã đóng");
            case JoinResult.Full f -> sendError(session, "ROOM_FULL", "Phòng đã đủ người xem");
            case JoinResult.Joined(Room room, WebSocketSession replaced) -> {
                session.getAttributes().put(ATTR_ROLE, "viewer");
                session.getAttributes().put(ATTR_ROOM, room.code());
                session.getAttributes().put(ATTR_VIEWER, msg.viewerId());
                if (replaced != null) {
                    // Session mới thắng (DESIGN #13). Gỡ thông tin phòng khỏi session cũ trước khi đóng,
                    // để afterConnectionClosed của nó không báo "viewer-left" nhầm.
                    replaced.getAttributes().remove(ATTR_ROOM);
                    closeQuietly(replaced, REPLACED);
                }
                log.info("room {}: viewer joined{} (viewers={})", mask(room.code()),
                        replaced != null ? " (replaced old tab)" : "", room.viewers().size());
                send(session, Map.of("type", "joined", "state", room.state().name(), "iceServers", ice.iceServers()));
                send(room.sharer(), Map.of("type", "viewer-joined", "viewerId", msg.viewerId()));
            }
        }
    }

    /** offer / answer / ice-candidate: server KHÔNG đọc nội dung SDP, chỉ chuyển đúng người nhận. */
    private void relay(WebSocketSession session, Incoming msg) throws IOException {
        Optional<Room> room = roomOf(session);
        if (room.isEmpty()) {
            sendError(session, "NOT_IN_ROOM", "Chưa vào phòng");
            return;
        }
        if (msg.data() == null || !msg.data().isObject()) {
            sendError(session, "BAD_MESSAGE", "Thiếu data");
            return;
        }

        WebSocketSession target;
        String from;
        if ("sharer".equals(session.getAttributes().get(ATTR_ROLE))) {
            // Sharer phải nói rõ gửi cho viewer nào (mỗi viewer 1 RTCPeerConnection).
            target = msg.to() == null ? null : room.get().viewers().get(msg.to());
            from = "sharer";
        } else {
            // Viewer chỉ được gửi cho sharer. Không cho viewer nói chuyện với viewer khác.
            target = room.get().sharer();
            from = (String) session.getAttributes().get(ATTR_VIEWER);
        }
        if (target == null) {
            sendError(session, "NO_TARGET", "Người nhận không còn trong phòng");
            return;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", msg.type());
        out.put("from", from);
        out.put("data", msg.data());
        send(target, out);
    }

    private void setStreamState(WebSocketSession session, Room.State state, String type) throws IOException {
        if (!"sharer".equals(session.getAttributes().get(ATTR_ROLE))) {
            sendError(session, "BAD_ROLE", "Chỉ người share được làm việc này");
            return;
        }
        Optional<Room> room = roomOf(session);
        if (room.isEmpty()) return;
        room.get().state(state);
        for (WebSocketSession viewer : room.get().viewers().values()) {
            send(viewer, Map.of("type", type));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession raw, CloseStatus status) throws IOException {
        Object role = raw.getAttributes().get(ATTR_ROLE);
        String code = (String) raw.getAttributes().get(ATTR_ROOM);
        if (code == null) return;

        WebSocketSession session = safe(raw);
        if ("sharer".equals(role)) {
            // Sharer đi → xoá phòng, báo mọi viewer (DESIGN #20). Video P2P đang chạy sẽ tự đứt
            // vì sharer cũng đã đóng peer connection.
            Optional<Room> closed = rooms.close(code, session);
            for (WebSocketSession viewer : closed.map(r -> r.viewers().values()).orElseGet(java.util.List::of)) {
                send(viewer, Map.of("type", "room-closed"));
            }
            closed.ifPresent(r -> log.info("room {} closed (rooms={})", mask(code), rooms.size()));
        } else if ("viewer".equals(role)) {
            String viewerId = (String) raw.getAttributes().get(ATTR_VIEWER);
            if (rooms.leave(code, viewerId, session)) {
                rooms.find(code).ifPresent(r -> sendQuietly(r.sharer(), Map.of("type", "viewer-left", "viewerId", viewerId)));
                log.info("room {}: viewer left", mask(code));
            }
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.debug("transport error: {}", exception.toString());
    }

    // ----------------------------------------------------------------- helpers

    private Optional<Room> roomOf(WebSocketSession session) {
        String code = (String) session.getAttributes().get(ATTR_ROOM);
        return code == null ? Optional.empty() : rooms.find(code);
    }

    /** Luôn gửi qua bản đã bọc (thread-safe), dù Spring đưa vào session gốc. */
    private static WebSocketSession safe(WebSocketSession raw) {
        Object safe = raw.getAttributes().get(ATTR_SAFE);
        return safe instanceof WebSocketSession s ? s : raw;
    }

    private void send(WebSocketSession session, Map<String, ?> payload) throws IOException {
        WebSocketSession target = safe(session);
        if (target.isOpen()) {
            target.sendMessage(new TextMessage(json.writeValueAsString(payload)));
        }
    }

    private void sendQuietly(WebSocketSession session, Map<String, ?> payload) {
        try {
            send(session, payload);
        } catch (IOException | IllegalStateException e) {
            log.debug("send failed: {}", e.toString());
        }
    }

    private void sendError(WebSocketSession session, String code, String message) throws IOException {
        send(session, Map.of("type", "error", "code", code, "message", message));
    }

    private static void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            session.close(status);
        } catch (IOException ignored) {
            // đã đóng rồi
        }
    }

    private static boolean isId(String value) {
        return value != null && ID.matcher(value).matches();
    }

    /** Mã phòng là bí mật (ai có mã là vào xem được) → KHÔNG ghi nguyên văn ra log. */
    private static String mask(String code) {
        return code.substring(0, 4) + "…";
    }
}
