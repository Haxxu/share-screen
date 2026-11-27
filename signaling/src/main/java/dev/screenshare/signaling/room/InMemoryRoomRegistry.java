package dev.screenshare.signaling.room;

import dev.screenshare.signaling.SignalingProperties;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;

@Component
public class InMemoryRoomRegistry implements RoomRegistry {

    /** 16 byte = 128 bit ngẫu nhiên → 22 ký tự base64url. Đoán mò là bất khả thi. */
    private static final int CODE_BYTES = 16;

    private final ConcurrentHashMap<String, Room> rooms = new ConcurrentHashMap<>();
    // SecureRandom, KHÔNG dùng Random/Math.random: Random đoán được giá trị tiếp theo nếu biết vài giá trị trước.
    private final SecureRandom random = new SecureRandom();
    private final int maxViewers;

    public InMemoryRoomRegistry(SignalingProperties props) {
        this.maxViewers = props.maxViewers();
    }

    @Override
    public Room create(WebSocketSession sharer) {
        while (true) {
            String code = newCode();
            Room room = new Room(code, newCode(), sharer);
            // putIfAbsent: nếu (cực hiếm) trùng mã thì sinh mã khác, không ghi đè phòng của người khác.
            if (rooms.putIfAbsent(code, room) == null) {
                return room;
            }
        }
    }

    @Override
    public Optional<Room> recreate(String code, String ownerToken, WebSocketSession sharer) {
        Room room = new Room(code, ownerToken, sharer);
        // putIfAbsent: KHÔNG BAO GIỜ ghi đè phòng đang tồn tại (dù người gọi có mật khẩu).
        return rooms.putIfAbsent(code, room) == null ? Optional.of(room) : Optional.empty();
    }

    @Override
    public boolean detachSharer(String code, WebSocketSession sharer) {
        AtomicReference<Boolean> detached = new AtomicReference<>(false);
        rooms.computeIfPresent(code, (c, room) -> {
            // Chỉ gỡ nếu vẫn đúng session đó: sharer đã resume bằng session mới thì session cũ đóng sau
            // không được gỡ mất session mới (cùng bài với leave(), DESIGN #13).
            if (room.sharer() == sharer) {
                room.sharer(null);
                detached.set(true);
            }
            return room;
        });
        return detached.get();
    }

    @Override
    public ResumeResult resume(String code, String ownerToken, WebSocketSession sharer) {
        AtomicReference<ResumeResult> result = new AtomicReference<>(new ResumeResult.NotFound());
        rooms.computeIfPresent(code, (c, room) -> {
            boolean tokenOk = ownerToken != null && MessageDigest.isEqual(
                    room.ownerToken().getBytes(StandardCharsets.UTF_8), ownerToken.getBytes(StandardCharsets.UTF_8));
            if (tokenOk) {
                WebSocketSession old = room.sharer();
                room.sharer(sharer);
                result.set(new ResumeResult.Resumed(room));
                if (old != null && old != sharer) {
                    // Sharer mở trang ở tab mới khi tab cũ chưa kịp đóng → tab mới thắng.
                    try { old.close(); } catch (Exception ignored) { /* đã đóng */ }
                }
            } else {
                result.set(new ResumeResult.Denied());
            }
            return room;
        });
        return result.get();
    }

    @Override
    public Optional<Room> closeIfAbandoned(String code) {
        AtomicReference<Room> removed = new AtomicReference<>();
        // Check "vẫn chưa có sharer" + xoá trong CÙNG một bước: tránh race với resume() chạy đúng lúc đó.
        rooms.computeIfPresent(code, (c, room) -> {
            if (room.sharer() == null) {
                removed.set(room);
                return null; // trả null trong compute = xoá key
            }
            return room;
        });
        return Optional.ofNullable(removed.get());
    }

    @Override
    public Optional<Room> find(String code) {
        return Optional.ofNullable(rooms.get(code));
    }

    @Override
    public JoinResult join(String code, String viewerId, WebSocketSession session) {
        AtomicReference<JoinResult> result = new AtomicReference<>(new JoinResult.NotFound());
        // computeIfPresent khoá "ô" chứa key này trong lúc chạy lambda → 2 người join cùng lúc
        // sẽ chạy LẦN LƯỢT, không thể cùng thấy "còn 1 chỗ" rồi cùng vào (race condition #25).
        rooms.computeIfPresent(code, (c, room) -> {
            WebSocketSession previous = room.viewers().get(viewerId);
            if (previous == null && room.viewers().size() >= maxViewers) {
                result.set(new JoinResult.Full());
                return room;
            }
            room.viewers().put(viewerId, session);
            result.set(new JoinResult.Joined(room, previous));
            return room;
        });
        return result.get();
    }

    @Override
    public boolean leave(String code, String viewerId, WebSocketSession session) {
        Room room = rooms.get(code);
        // remove(key, value): chỉ xoá nếu vẫn là đúng session này. Khi tab mới đã thay tab cũ,
        // tab cũ đóng sau → không được xoá mất tab mới.
        return room != null && room.viewers().remove(viewerId, session);
    }

    @Override
    public Optional<Room> close(String code, WebSocketSession sharer) {
        Room room = rooms.get(code);
        if (room != null && room.sharer() == sharer && rooms.remove(code, room)) {
            return Optional.of(room);
        }
        return Optional.empty();
    }

    @Override
    public int size() {
        return rooms.size();
    }

    private String newCode() {
        byte[] bytes = new byte[CODE_BYTES];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
