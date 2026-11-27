package dev.screenshare.signaling.room;

import dev.screenshare.signaling.SignalingProperties;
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
            Room room = new Room(code, sharer);
            // putIfAbsent: nếu (cực hiếm) trùng mã thì sinh mã khác, không ghi đè phòng của người khác.
            if (rooms.putIfAbsent(code, room) == null) {
                return room;
            }
        }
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
