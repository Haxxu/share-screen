package dev.screenshare.signaling.room;

import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.socket.WebSocketSession;

/**
 * Một phòng: 1 sharer + tối đa N viewer (DESIGN #8).
 *
 * Thread safety: mọi thay đổi (thêm/xoá viewer) đều đi qua RoomRegistry, bên trong
 * ConcurrentHashMap.compute* nên đã atomic. Các luồng khác chỉ ĐỌC (để chuyển tiếp tin),
 * nên viewers dùng ConcurrentHashMap và state là volatile để luồng khác thấy giá trị mới.
 */
public final class Room {

    public enum State { WAITING, LIVE }

    private final String code;
    private final WebSocketSession sharer;
    private final Map<String, WebSocketSession> viewers = new ConcurrentHashMap<>();
    private final Instant createdAt = Instant.now();
    private volatile State state = State.WAITING;

    Room(String code, WebSocketSession sharer) {
        this.code = code;
        this.sharer = sharer;
    }

    public String code() { return code; }
    public WebSocketSession sharer() { return sharer; }
    public Map<String, WebSocketSession> viewers() { return viewers; }
    public Instant createdAt() { return createdAt; }
    public State state() { return state; }
    public void state(State state) { this.state = state; }
}
