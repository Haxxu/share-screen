package dev.screenshare.signaling.ws;

import dev.screenshare.signaling.SignalingProperties;
import dev.screenshare.signaling.auth.PasswordGate;
import dev.screenshare.signaling.ice.IceServerProvider;
import dev.screenshare.signaling.room.Room;
import dev.screenshare.signaling.room.RoomRegistry;
import dev.screenshare.signaling.room.RoomRegistry.JoinResult;
import dev.screenshare.signaling.room.RoomRegistry.ResumeResult;
import dev.screenshare.signaling.voice.VoiceHandler;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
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
    /** Người share bấm "Mời ra". Client KHÔNG tự nối lại với mã này. */
    static final CloseStatus KICKED = new CloseStatus(4004, "kicked");
    /** Quá lâu không có tin nào (kể cả ping 25 s) → kết nối đã chết lặng, trả slot. Client sẽ tự nối lại. */
    static final CloseStatus IDLE = new CloseStatus(4005, "idle timeout");
    private static final int MAX_ATTEMPTS_PER_SESSION = 3;
    /** Client ping mỗi 25 s → 70 s không thấy gì = đã lỡ 2 lần ping liên tiếp. */
    private static final Duration IDLE_TIMEOUT = Duration.ofSeconds(70);

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");

    // Thuộc tính lưu trên từng session
    private static final String ATTR_SAFE = "safe";
    private static final String ATTR_ROLE = "role";
    private static final String ATTR_ROOM = "room";
    private static final String ATTR_VIEWER = "viewerId";
    private static final String ATTR_ATTEMPTS = "authAttempts";
    private static final String ATTR_CLIENT = "client";
    private static final String ATTR_LAST_SEEN = "lastSeen";

    private final RoomRegistry rooms;
    private final IceServerProvider ice;
    private final VoiceHandler voice;
    private final PasswordGate shareGate;
    private final PasswordGate viewGate;
    /** Mọi kết nối đang mở, để quét định kỳ tìm kết nối chết lặng. */
    private final Map<String, WebSocketSession> open = new ConcurrentHashMap<>();
    private final ObjectMapper json;
    private final int maxMessageBytes;

    /** Giữ phòng bao lâu sau khi sharer rớt kết nối (GĐ6). */
    private final Duration roomGrace;
    /** Một luồng nền để hẹn giờ xoá phòng bị bỏ. Daemon: không giữ JVM sống khi tắt app. */
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "room-grace");
        t.setDaemon(true);
        return t;
    });

    public SignalingHandler(RoomRegistry rooms, IceServerProvider ice,
            @Qualifier("shareGate") PasswordGate shareGate, @Qualifier("viewGate") PasswordGate viewGate,
            ObjectMapper json, SignalingProperties props, VoiceHandler voice,
            @Value("${signaling.room-grace:60s}") Duration roomGrace) {
        this.roomGrace = roomGrace;
        this.rooms = rooms;
        this.ice = ice;
        this.voice = voice;
        this.shareGate = shareGate;
        this.viewGate = viewGate;
        this.json = json;
        this.maxMessageBytes = props.maxMessageBytes();
        scheduler.scheduleWithFixedDelay(this::closeIdleSessions, 20, 20, TimeUnit.SECONDS);
    }

    /** Tin client gửi lên. Field nào không dùng thì null. */
    public record Incoming(String type, String code, String viewerId, String to, String password, String ownerToken,
            Boolean connected, Boolean mobile, JsonNode data,
            // Voice (docs/VOICE.md §7): kênh, người stream, tên hiển thị. Danh tính KHÔNG lấy từ tin, chỉ từ cookie.
            String channel, String streamer, String displayName) {}

    @Override
    public void afterConnectionEstablished(WebSocketSession raw) {
        // IP thật của client: đi qua Cloudflare Tunnel thì địa chỉ kết nối luôn là 127.0.0.1 (cloudflared),
        // IP thật nằm ở header CF-Connecting-IP. Tin header này được vì server chỉ nghe 127.0.0.1:
        // từ ngoài KHÔNG gọi thẳng vào được, mọi request đều phải qua Cloudflare.
        String cfIp = raw.getHandshakeHeaders().getFirst("CF-Connecting-IP");
        String client = cfIp != null ? cfIp
                : raw.getRemoteAddress() != null ? raw.getRemoteAddress().getAddress().getHostAddress() : "unknown";
        raw.getAttributes().put(ATTR_CLIENT, client);
        raw.getAttributes().put(ATTR_LAST_SEEN, System.nanoTime());
        open.put(raw.getId(), raw);

        // WebSocketSession KHÔNG cho phép 2 luồng cùng sendMessage (sẽ ném IllegalStateException).
        // Ở đây nhiều luồng có thể gửi vào cùng 1 session (vd: sharer + server cùng gửi cho viewer),
        // nên bọc bằng decorator: nó xếp hàng các tin và gửi lần lượt.
        // Giới hạn: gửi quá 5 s hoặc hàng đợi quá 512 KB (client quá chậm) → đóng session.
        raw.getAttributes().put(ATTR_SAFE, new ConcurrentWebSocketSessionDecorator(raw, 5_000, 512 * 1024));
    }

    @Override
    protected void handleTextMessage(WebSocketSession raw, TextMessage message) throws IOException {
        raw.getAttributes().put(ATTR_LAST_SEEN, System.nanoTime());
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
            case "resume-room" -> resumeRoom(session, msg);
            case "join-room" -> joinRoom(session, msg);
            case "kick-viewer" -> kickViewer(session, msg);
            case "offer", "answer", "ice-candidate" -> relay(session, msg);
            case "stream-started" -> setStreamState(session, Room.State.LIVE, "stream-started");
            case "stream-stopped" -> setStreamState(session, Room.State.WAITING, "stream-stopped");
            // Mọi tin voice-* do VoiceHandler lo (kiểm tra đăng nhập nằm ở đó).
            default -> {
                if (msg.type().startsWith("voice-")) {
                    Map<String, Object> reply = voice.handle(session, msg);
                    if (reply != null) send(session, reply);
                } else {
                    sendError(session, "UNKNOWN_TYPE", "Không hỗ trợ type này");
                }
            }
        }
    }

    private void createRoom(WebSocketSession session, Incoming msg) throws IOException {
        // Idempotent (DESIGN #14): session này đã có phòng thì trả lại phòng cũ, không tạo thêm.
        Optional<Room> existing = roomOf(session);
        if (existing.isPresent() && "sharer".equals(session.getAttributes().get(ATTR_ROLE))) {
            sendRoomCreated(session, existing.get(), false);
            return;
        }
        if (session.getAttributes().get(ATTR_ROLE) != null) {
            sendError(session, "BAD_ROLE", "Session này đã là viewer");
            return;
        }
        if (!authorize(session, shareGate, msg.password())) {
            return;
        }
        Room room = rooms.create(session);
        session.getAttributes().put(ATTR_ROLE, "sharer");
        session.getAttributes().put(ATTR_ROOM, room.code());
        log.info("room {} created (rooms={})", mask(room.code()), rooms.size());
        sendRoomCreated(session, room, false);
    }

    /**
     * GĐ6: sharer quay lại sau khi rớt WebSocket (mạng chập chờn, F5 trang Share, server restart).
     *  - Phòng còn (trong 60 s chờ) + đúng owner token → lấy lại quyền sharer, viewer không bị đá ra.
     *  - Phòng không còn (server restart) → tạo lại ĐÚNG mã cũ, cần mật khẩu như tạo phòng mới.
     *    Nhờ vậy link người xem đang cầm vẫn dùng được.
     */
    private void resumeRoom(WebSocketSession session, Incoming msg) throws IOException {
        if (session.getAttributes().get(ATTR_ROLE) != null) {
            sendError(session, "BAD_ROLE", "Session này đã có vai trò");
            return;
        }
        if (!isId(msg.code()) || !isId(msg.ownerToken())) {
            sendError(session, "BAD_MESSAGE", "code/ownerToken không hợp lệ");
            return;
        }

        Room room;
        boolean recreated = false;
        switch (rooms.resume(msg.code(), msg.ownerToken(), session)) {
            case ResumeResult.Resumed(Room r) -> room = r;
            case ResumeResult.Denied d -> {
                sendError(session, "RESUME_DENIED", "Không lấy lại được phòng này");
                return;
            }
            case ResumeResult.NotFound nf -> {
                if (!authorize(session, shareGate, msg.password())) return;
                Optional<Room> fresh = rooms.recreate(msg.code(), msg.ownerToken(), session);
                if (fresh.isEmpty()) {
                    sendError(session, "RESUME_DENIED", "Không lấy lại được phòng này");
                    return;
                }
                room = fresh.get();
                recreated = true;
            }
        }

        session.getAttributes().put(ATTR_ROLE, "sharer");
        session.getAttributes().put(ATTR_ROOM, room.code());
        log.info("room {} {} (rooms={})", mask(room.code()), recreated ? "re-created" : "resumed", rooms.size());
        sendRoomCreated(session, room, true);
        // Báo lại danh sách viewer đang ở trong phòng: sharer tự quyết ai cần kết nối lại, ai vẫn đang xem tốt.
        for (String viewerId : room.viewers().keySet()) {
            send(session, Map.of("type", "viewer-joined", "viewerId", viewerId));
        }
    }

    /** Credential TURN chỉ cấp cho người ĐÃ có phòng hợp lệ (sharer tạo phòng, viewer có đúng mã). */
    private void sendRoomCreated(WebSocketSession session, Room room, boolean resumed) throws IOException {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "room-created");
        out.put("code", room.code());
        out.put("ownerToken", room.ownerToken());
        out.put("resumed", resumed);
        out.put("iceServers", ice.iceServers());
        send(session, out);
    }

    /**
     * Kiểm tra mật khẩu (Share: tạo phòng · View: vào phòng). Bộ đếm sai tính theo IP client (PasswordGate).
     * Sai quá 3 lần trên 1 kết nối → ngắt kết nối.
     */
    private boolean authorize(WebSocketSession session, PasswordGate gate, String password) throws IOException {
        switch (gate.check(password, client(session))) {
            case OK -> {
                return true;
            }
            case REQUIRED -> sendError(session, "AUTH_REQUIRED", "Cần mật khẩu");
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
        // Mật khẩu người xem: kiểm tra TRƯỚC khi chiếm slot. Không có mật khẩu thì ai có link cũng vào được.
        if (!authorize(session, viewGate, msg.password())) {
            return;
        }

        switch (rooms.join(msg.code(), msg.viewerId(), session)) {
            case JoinResult.NotFound nf -> sendError(session, "ROOM_NOT_FOUND", "Phòng không tồn tại hoặc đã đóng");
            case JoinResult.Full f -> {
                // Ghi lại để có bằng chứng khi nghi "ai đó chiếm slot" (IP đã che bớt).
                log.warn("room {}: rejected viewer {} (room full) from {}", mask(msg.code()), mask(msg.viewerId()),
                        maskIp(client(session)));
                sendError(session, "ROOM_FULL", "Phòng đã đủ người xem");
            }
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
                log.info("room {}: viewer {} joined{} from {} (viewers={})", mask(room.code()), mask(msg.viewerId()),
                        replaced != null ? " (replaced old tab)" : "", maskIp(client(session)), room.viewers().size());
                send(session, Map.of("type", "joined", "state", room.state().name(), "iceServers", ice.iceServers()));
                // connected = viewer báo "video của tôi vẫn đang chạy" (chỉ WebSocket vừa nối lại) → sharer
                // không cần tạo kết nối mới. Sharer đang mất kết nối (null) → sẽ nhận danh sách khi resume.
                WebSocketSession sharer = room.sharer();
                if (sharer != null) {
                    // mobile: viewer đang dùng điện thoại → trang Share gợi ý cấu hình nhẹ (giải mã 1440p VP8 trên
                    // điện thoại rất nặng, Android dễ giết tab).
                    send(sharer, Map.of("type", "viewer-joined", "viewerId", msg.viewerId(),
                            "connected", Boolean.TRUE.equals(msg.connected()),
                            "mobile", Boolean.TRUE.equals(msg.mobile())));
                }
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

    /**
     * Người share mời một người xem ra khỏi phòng (vd: lạ mặt chiếm slot). Đóng kết nối với mã 4004:
     * client của người xem sẽ KHÔNG tự nối lại. Muốn chặn hẳn thì đặt mật khẩu người xem.
     */
    private void kickViewer(WebSocketSession session, Incoming msg) throws IOException {
        if (!"sharer".equals(session.getAttributes().get(ATTR_ROLE))) {
            sendError(session, "BAD_ROLE", "Chỉ người share được làm việc này");
            return;
        }
        Optional<Room> room = roomOf(session);
        WebSocketSession target = room.isEmpty() || msg.viewerId() == null ? null : room.get().viewers().get(msg.viewerId());
        if (target == null) {
            sendError(session, "NO_TARGET", "Người xem không còn trong phòng");
            return;
        }
        log.info("room {}: sharer kicked viewer {} ({})", mask(room.get().code()), mask(msg.viewerId()),
                maskIp(client(target)));
        closeQuietly(target, KICKED); // afterConnectionClosed sẽ gỡ khỏi phòng và báo viewer-left cho sharer
    }

    /**
     * Quét định kỳ: kết nối nào quá IDLE_TIMEOUT không gửi gì (kể cả ping 25 s) là đã chết lặng
     * (điện thoại tắt màn hình, đổi mạng, NAT quên kết nối…) nhưng TCP chưa báo đóng.
     * Không dọn thì nó giữ slot người xem → người thật vào lại bị "phòng đầy".
     */
    private void closeIdleSessions() {
        long now = System.nanoTime();
        for (WebSocketSession raw : open.values()) {
            Object last = raw.getAttributes().get(ATTR_LAST_SEEN);
            if (last instanceof Long seen && now - seen > IDLE_TIMEOUT.toNanos()) {
                log.info("closing idle connection ({}, no message for {} s)", maskIp(client(raw)),
                        Duration.ofNanos(now - seen).toSeconds());
                closeQuietly(safe(raw), IDLE);
            }
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession raw, CloseStatus status) throws IOException {
        open.remove(raw.getId());
        Object role = raw.getAttributes().get(ATTR_ROLE);
        String code = (String) raw.getAttributes().get(ATTR_ROOM);
        if (code == null) return;

        WebSocketSession session = safe(raw);
        if ("sharer".equals(role)) {
            // GĐ6: KHÔNG xoá phòng ngay. Có thể chỉ là mạng chập chờn hoặc F5 → giữ phòng một lúc để sharer
            // quay lại (resume-room). Video P2P đang chạy không phụ thuộc WebSocket nên vẫn tiếp tục (#18).
            if (rooms.detachSharer(code, session)) {
                log.info("room {}: sharer disconnected, keeping room for {} s", mask(code), roomGrace.toSeconds());
                scheduler.schedule(() -> closeAbandoned(code), roomGrace.toMillis(), TimeUnit.MILLISECONDS);
            }
        } else if ("viewer".equals(role)) {
            String viewerId = (String) raw.getAttributes().get(ATTR_VIEWER);
            if (rooms.leave(code, viewerId, session)) {
                rooms.find(code).map(Room::sharer)
                        .ifPresent(s -> sendQuietly(s, Map.of("type", "viewer-left", "viewerId", viewerId)));
                log.info("room {}: viewer left", mask(code));
            }
        }
    }

    /** Hết thời gian chờ: sharer vẫn chưa quay lại → xoá phòng thật, báo viewer. */
    private void closeAbandoned(String code) {
        rooms.closeIfAbandoned(code).ifPresent(room -> {
            log.info("room {} closed: sharer did not come back (rooms={})", mask(code), rooms.size());
            for (WebSocketSession viewer : room.viewers().values()) {
                sendQuietly(viewer, Map.of("type", "room-closed"));
            }
        });
    }

    @PreDestroy
    void shutdown() {
        scheduler.shutdownNow();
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

    private static String client(WebSocketSession session) {
        Object c = session.getAttributes().get(ATTR_CLIENT);
        return c == null ? "unknown" : c.toString();
    }

    /** IP là dữ liệu cá nhân → log chỉ giữ nửa đầu, đủ để phân biệt "cùng một người hay người lạ". */
    public static String maskIp(String ip) {
        if (ip == null) return "unknown";
        if (ip.contains(".")) {
            String[] p = ip.split("\\.");
            return p.length == 4 ? p[0] + "." + p[1] + ".x.x" : "x";
        }
        String[] p = ip.split(":");
        return p.length > 2 ? p[0] + ":" + p[1] + ":…" : "x";
    }
}
