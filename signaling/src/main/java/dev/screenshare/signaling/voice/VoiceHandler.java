package dev.screenshare.signaling.voice;

import dev.screenshare.signaling.VoiceProperties;
import dev.screenshare.signaling.auth.SessionHandshakeInterceptor;
import dev.screenshare.signaling.ice.IceServerProvider;
import dev.screenshare.signaling.profile.ProfileStore;
import dev.screenshare.signaling.voice.VoiceRegistry.JoinResult;
import dev.screenshare.signaling.voice.VoiceRegistry.KickResult;
import dev.screenshare.signaling.voice.VoiceRegistry.Left;
import dev.screenshare.signaling.voice.VoiceRegistry.Member;
import dev.screenshare.signaling.voice.VoiceRegistry.RelayResult;
import dev.screenshare.signaling.voice.VoiceRegistry.StreamEvent;
import dev.screenshare.signaling.voice.VoiceRegistry.StreamResult;
import dev.screenshare.signaling.wire.Incoming;
import dev.screenshare.signaling.wire.SessionSender;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

/**
 * Xử lý các tin "voice-*" và việc chuyển tiếp offer/answer/ice giữa thành viên cùng kênh (docs/VOICE.md §7).
 * Server chỉ là bưu tá: không bao giờ đọc nội dung `data` (SDP/ICE), audio đi P2P.
 *
 * Danh tính luôn là username gắn vào session lúc handshake, không bao giờ lấy từ nội dung tin.
 */
@Component
public class VoiceHandler {

    private static final Logger log = LoggerFactory.getLogger(VoiceHandler.class);
    private static final Pattern CHANNEL_ID = Pattern.compile("[a-z0-9_-]{1,32}");
    /** Cùng mã với SignalingHandler.REPLACED: tab này bị tab mới của cùng người thay thế. */
    private static final CloseStatus REPLACED = new CloseStatus(4001, "replaced");

    private final VoiceProperties props;
    private final VoiceRegistry registry;
    private final IceServerProvider ice;
    private final SessionSender sender;

    /** Session đã đăng ký nhận voice-servers push (sessionId → session). */
    private final Map<String, WebSocketSession> subscribers = new ConcurrentHashMap<>();

    /** Hẹn giờ hết grace. Daemon: không giữ JVM sống khi tắt app. */
    private final ScheduledExecutorService graceScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "voice-grace");
        t.setDaemon(true);
        return t;
    });
    /**
     * Push voice-servers chạy tuần tự trên MỘT luồng, và mỗi lần chụp snapshot lúc chạy: dù nhiều thay đổi
     * xảy ra cùng lúc ở nhiều luồng, bản push cuối cùng luôn phản ánh trạng thái mới nhất (không có chuyện
     * bản cũ đến sau bản mới).
     */
    private final ExecutorService pusher = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "voice-push");
        t.setDaemon(true);
        return t;
    });

    private final ProfileStore profiles;

    public VoiceHandler(VoiceProperties props, VoiceRegistry registry, IceServerProvider ice, SessionSender sender,
            ProfileStore profiles) {
        this.profiles = profiles;
        this.props = props;
        this.registry = registry;
        this.ice = ice;
        this.sender = sender;
    }

    public static String username(WebSocketSession session) {
        return (String) session.getAttributes().get(SessionHandshakeInterceptor.ATTR_USERNAME);
    }

    /** Xử lý voice-*. Mọi phản hồi gửi thẳng qua sender (có thể gửi cho nhiều session). */
    public void handle(WebSocketSession session, Incoming msg) throws IOException {
        String user = username(session);
        if (user == null) {
            error(session, "AUTH_REQUIRED", "Cần đăng nhập");
            return;
        }
        switch (msg.type()) {
            case "voice-servers" -> {
                subscribers.put(session.getId(), session);
                sender.send(session, serversPayload());
            }
            case "voice-join" -> join(session, user, msg);
            case "voice-leave" -> leave(session, user);
            case "voice-kick" -> kick(session, user, msg);
            case "voice-state" -> state(session, user, msg);
            case "voice-stream-start" -> stream(session, registry.startStream(user, session));
            case "voice-stream-stop" -> stream(session, registry.stopStream(user, session));
            case "voice-stream-watch" -> watch(session, user, msg);
            case "voice-stream-view" -> view(session, user, msg);
            case "voice-stream-unwatch" -> stream(session, msg.streamer() == null ? null
                    : registry.unwatch(user, session, msg.streamer()));
            default -> error(session, "UNKNOWN_TYPE", "Không hỗ trợ type này");
        }
    }

    // ------------------------------------------------------------------------------------------- join

    private void join(WebSocketSession session, String user, Incoming msg) throws IOException {
        String channel = msg.channel();
        if (channel == null || !CHANNEL_ID.matcher(channel).matches()) {
            error(session, "BAD_MESSAGE", "channel không hợp lệ");
            return;
        }
        switch (registry.join(channel, user, session, msg.muted(), msg.deafened())) {
            case JoinResult.NotFound nf -> error(session, "CHANNEL_NOT_FOUND", "Kênh không tồn tại");
            case JoinResult.Full f -> error(session, "CHANNEL_FULL", "Kênh đã đủ người");
            case JoinResult.Joined j -> {
                // Từ đây mọi thứ cần gửi đã được chốt trong MỘT bước atomic của registry; phần dưới chỉ gửi.
                if (j.replaced() != null) {
                    // Gỡ khỏi danh sách push rồi đóng. Registry đã chuyển chủ sang session mới, nên lúc session cũ
                    // đóng, detach() thấy không còn là chủ → không xoá nhầm thành viên của session mới.
                    subscribers.remove(j.replaced().getId());
                    log.info("voice: {} replaced by a new connection in #{}", user, channel);
                    sender.closeQuietly(j.replaced(), REPLACED);
                }
                if (j.left() != null) sendLeft(j.left());
                // Tab mới thay tab cũ: báo stream của tab cũ đã chết cho watcher / streamer liên quan.
                sendStreamEvents(j.streamEvents());

                Map<String, Object> joined = new LinkedHashMap<>();
                joined.put("type", "voice-member-joined");
                joined.put("channel", channel);
                joined.put("username", user);
                joined.put("muted", j.self().muted());
                joined.put("deafened", j.self().deafened());
                // connected = LỜI CLIENT: "tôi vẫn còn peer connection chạy được" (chỉ WebSocket vừa nối lại).
                // false = trang mới (F5, tab mới thay tab cũ): không còn peer nào, gen của nó bắt đầu lại từ 1
                // → người cũ phải bỏ peer cũ và chờ offer mới. Nếu lấy trạng thái phía server (luôn true sau khi
                // gắn session mới), người cũ sẽ giữ peer chết và bỏ qua offer gen 1 vì tưởng là offer cũ.
                joined.put("connected", Boolean.TRUE.equals(msg.connected()));
                // THỨ TỰ QUAN TRỌNG: báo "người mới vào" cho những người đang ở trong kênh TRƯỚC khi gửi
                // voice-joined cho người mới. Người mới chỉ bắt đầu gửi offer sau khi nhận voice-joined, mà tin gửi
                // vào mỗi session đi theo đúng thứ tự xếp hàng → người cũ luôn biết người mới trước khi offer của
                // người mới tới nơi (nếu không, offer có thể bị client người cũ bỏ qua vì chưa biết người này).
                for (WebSocketSession other : j.recipients()) sender.sendQuietly(other, joined);

                Map<String, Object> out = new LinkedHashMap<>();
                out.put("type", "voice-joined");
                out.put("channel", channel);
                out.put("members", members(j.others()));
                out.put("iceServers", ice.iceServers());
                sender.send(session, out);

                if (!j.idempotent()) {
                    log.info("voice: {} joined #{} (others={})", user, channel, j.others().size());
                    pushServers();
                }
            }
        }
    }

    private void leave(WebSocketSession session, String user) throws IOException {
        var left = registry.leave(user, session);
        if (left.isEmpty()) {
            error(session, "NOT_IN_CHANNEL", "Chưa ở trong kênh nào");
            return;
        }
        log.info("voice: {} left #{}", user, left.get().channel());
        sendLeft(left.get());
        pushServers();
    }

    /** Chỉ admin (config), chỉ trong cùng kênh. Gỡ như voice-leave; WebSocket người bị kick vẫn mở (họ có thể vào lại). */
    private void kick(WebSocketSession session, String user, Incoming msg) throws IOException {
        if (!props.admins().contains(user)) {
            error(session, "FORBIDDEN", "Chỉ admin mới được kick");
            return;
        }
        String target = msg.username();
        if (target == null || target.equals(user)) {
            error(session, "BAD_MESSAGE", "username không hợp lệ (không thể tự kick mình)");
            return;
        }
        switch (registry.kick(user, session, target)) {
            case KickResult.NotInChannel r -> error(session, "NOT_IN_CHANNEL", "Chưa ở trong kênh nào");
            case KickResult.NoTarget r -> error(session, "NO_TARGET", "Người này không ở trong kênh của bạn");
            case KickResult.Kicked k -> {
                log.info("voice: {} kicked {} from #{}", user, target, k.left().channel());
                // Như leave (tin stream + member-left cho người còn lại), cộng voice-kicked cho người bị kick
                // để client của họ tự dọn peer và báo lý do.
                sendLeft(k.left());
                sender.sendQuietly(k.target(), Map.of("type", "voice-kicked", "by", user));
                pushServers();
            }
        }
    }

    private void state(WebSocketSession session, String user, Incoming msg) throws IOException {
        if (msg.muted() == null || msg.deafened() == null) {
            error(session, "BAD_MESSAGE", "Thiếu muted/deafened");
            return;
        }
        var change = registry.setState(user, session, msg.muted(), msg.deafened());
        if (change.isEmpty()) {
            error(session, "NOT_IN_CHANNEL", "Chưa ở trong kênh nào");
            return;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "voice-state");
        out.put("username", user);
        out.put("muted", msg.muted());
        out.put("deafened", msg.deafened());
        for (WebSocketSession other : change.get().recipients()) sender.sendQuietly(other, out);
        pushServers();
    }

    // ------------------------------------------------------------------------------------------- stream (Go Live)

    /** result == null: tin thiếu `streamer`. Thứ tự gửi: tin cho streamer/watcher trước, voice-servers push sau. */
    private void stream(WebSocketSession session, StreamResult result) throws IOException {
        switch (result) {
            case null -> error(session, "BAD_MESSAGE", "Thiếu streamer");
            case StreamResult.NotInChannel r -> error(session, "NOT_IN_CHANNEL", "Chưa ở trong kênh nào");
            case StreamResult.NotLive r -> error(session, "NOT_LIVE", "Người này không đang stream trong kênh của bạn");
            case StreamResult.Full r -> error(session, "STREAM_FULL", "Stream đã đủ người xem");
            case StreamResult.Bad r -> error(session, "BAD_MESSAGE", "Không thể xem chính mình");
            case StreamResult.Ok ok -> {
                sendStreamEvents(ok.events());
                if (ok.changed()) pushServers();
            }
        }
    }

    /** view là tuỳ chọn (client cũ không gửi = chất lượng gốc); có mà sai kiểu thì từ chối cả tin. */
    private void watch(WebSocketSession session, String user, Incoming msg) throws IOException {
        ViewRequest view = null;
        if (msg.view() != null && !msg.view().isNull()) {
            var parsed = ViewRequest.parse(msg.view());
            if (parsed.isEmpty()) {
                error(session, "BAD_MESSAGE", "view không hợp lệ");
                return;
            }
            view = parsed.get();
        }
        stream(session, msg.streamer() == null ? null : registry.watch(user, session, msg.streamer(), view));
    }

    private void view(WebSocketSession session, String user, Incoming msg) throws IOException {
        var parsed = ViewRequest.parse(msg.view());
        if (msg.streamer() == null || parsed.isEmpty()) {
            error(session, "BAD_MESSAGE", "Thiếu streamer hoặc view không hợp lệ");
            return;
        }
        stream(session, registry.view(user, session, msg.streamer(), parsed.get()));
    }

    // ------------------------------------------------------------------------------------------- relay

    /** offer / answer / ice-candidate giữa hai thành viên cùng kênh. `data` chuyển nguyên văn, không đọc. */
    public void relay(WebSocketSession session, Incoming msg) throws IOException {
        String user = username(session);
        if (user == null) {
            error(session, "AUTH_REQUIRED", "Cần đăng nhập");
            return;
        }
        if (msg.data() == null || !msg.data().isObject()) {
            error(session, "BAD_MESSAGE", "Thiếu data");
            return;
        }
        switch (registry.relayTarget(user, session, msg.to())) {
            case RelayResult.NotInChannel n -> error(session, "NOT_IN_CHANNEL", "Chưa ở trong kênh nào");
            case RelayResult.NoTarget n -> error(session, "NO_TARGET", "Người nhận không còn trong kênh");
            case RelayResult.Target t -> {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("type", msg.type());
                out.put("from", t.from());
                out.put("data", msg.data());
                sender.send(t.session(), out);
            }
        }
    }

    // ------------------------------------------------------------------------- đóng kết nối + grace

    /** WebSocket đóng (không phải voice-leave): giữ chỗ một lúc để người dùng nối lại (VD11). */
    public void onClosed(WebSocketSession session) {
        subscribers.remove(session.getId());
        String user = username(session);
        if (user == null) return;
        // Sổ lưu session đã bọc decorator (handle() nhận bản đó) → so sánh danh tính phải dùng cùng bản.
        registry.detach(user, SessionSender.safe(session)).ifPresent(d -> {
            long ms = props.memberGrace().toMillis();
            log.info("voice: {} disconnected from #{}, holding the seat for {} ms", user, d.channel(), ms);
            graceScheduler.schedule(() -> expire(d.username(), d.generation()), ms, TimeUnit.MILLISECONDS);
            pushServers();
        });
    }

    private void expire(String username, long generation) {
        registry.expire(username, generation).ifPresent(left -> {
            log.info("voice: {} did not come back to #{}, removed", username, left.channel());
            sendLeft(left);
            pushServers();
        });
    }

    @PreDestroy
    void shutdown() {
        graceScheduler.shutdownNow();
        pusher.shutdownNow();
    }

    // ------------------------------------------------------------------------------------------- helpers

    /** Tin về stream, gửi TRƯỚC voice-servers push để client thấy sự kiện rồi mới thấy số liệu. */
    private void sendStreamEvents(List<StreamEvent> events) {
        for (StreamEvent ev : events) {
            Map<String, Object> out = new LinkedHashMap<>();
            switch (ev.kind()) {
                case WATCHER_JOINED -> {
                    out.put("type", "voice-stream-watcher-joined");
                    out.put("username", ev.subject());
                    if (ev.view() != null) out.put("view", ev.view().toWire());
                }
                case WATCHER_VIEW -> {
                    out.put("type", "voice-stream-watcher-view");
                    out.put("username", ev.subject());
                    out.put("view", ev.view().toWire());
                }
                case WATCHER_LEFT -> {
                    out.put("type", "voice-stream-watcher-left");
                    out.put("username", ev.subject());
                }
                case ENDED -> {
                    out.put("type", "voice-stream-ended");
                    out.put("streamer", ev.subject());
                }
            }
            sender.sendQuietly(ev.to(), out);
        }
    }

    private void sendLeft(Left left) {
        sendStreamEvents(left.streamEvents());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "voice-member-left");
        out.put("channel", left.channel());
        out.put("username", left.username());
        for (WebSocketSession other : left.recipients()) sender.sendQuietly(other, out);
    }

    /** Có người đổi tên hiển thị: mọi client đã đăng ký nhận bản voice-servers mới. */
    public void profilesChanged() {
        pushServers();
    }

    private void pushServers() {
        try {
            pusher.execute(() -> {
                Map<String, Object> payload = serversPayload();
                for (WebSocketSession s : subscribers.values()) sender.sendQuietly(s, payload);
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            // đang tắt app
        }
    }

    private Map<String, Object> serversPayload() {
        Map<String, List<Member>> snap = registry.snapshot();
        List<Object> servers = new ArrayList<>();
        for (VoiceProperties.Server s : props.servers()) {
            List<Object> channels = new ArrayList<>();
            for (VoiceProperties.Channel c : s.channels()) {
                Map<String, Object> ch = new LinkedHashMap<>();
                ch.put("id", c.id());
                ch.put("name", c.name());
                ch.put("members", members(snap.getOrDefault(c.id(), List.of())));
                channels.add(ch);
            }
            Map<String, Object> sv = new LinkedHashMap<>();
            sv.put("id", s.id());
            sv.put("name", s.name());
            sv.put("channels", channels);
            servers.add(sv);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "voice-servers");
        out.put("servers", servers);
        return out;
    }

    private List<Object> members(List<Member> list) {
        List<Object> out = new ArrayList<>();
        for (Member m : list) {
            Map<String, Object> o = new LinkedHashMap<>();
            o.put("username", m.username());
            o.put("displayName", profiles.displayName(m.username()).orElse(null));
            o.put("muted", m.muted());
            o.put("deafened", m.deafened());
            o.put("connected", m.connected());
            o.put("live", m.live());
            o.put("watchers", m.watchers());
            out.add(o);
        }
        return out;
    }

    private void error(WebSocketSession session, String code, String message) throws IOException {
        sender.send(session, Map.of("type", "error", "code", code, "message", message));
    }
}
