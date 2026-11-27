package dev.screenshare.signaling.room;

import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.socket.WebSocketSession;

/**
 * Một phòng: 1 sharer + tối đa N viewer (DESIGN #8).
 *
 * Thread safety: mọi thay đổi (thêm/xoá viewer, đổi sharer) đều đi qua RoomRegistry, bên trong
 * ConcurrentHashMap.compute* nên đã atomic. Các luồng khác chỉ ĐỌC (để chuyển tiếp tin),
 * nên viewers dùng ConcurrentHashMap, còn sharer/state là volatile để luồng khác thấy giá trị mới.
 */
public final class Room {

    public enum State { WAITING, LIVE }

    private final String code;
    /** Bí mật chỉ sharer biết: dùng để lấy lại quyền sharer sau khi rớt kết nối (GĐ6). */
    private final String ownerToken;
    private final Map<String, WebSocketSession> viewers = new ConcurrentHashMap<>();
    private final Instant createdAt = Instant.now();
    /** null = sharer đang mất kết nối, phòng còn được giữ trong thời gian chờ (GĐ6). */
    private volatile WebSocketSession sharer;
    private volatile State state = State.WAITING;

    Room(String code, String ownerToken, WebSocketSession sharer) {
        this.code = code;
        this.ownerToken = ownerToken;
        this.sharer = sharer;
    }

    public String code() { return code; }
    public String ownerToken() { return ownerToken; }
    public WebSocketSession sharer() { return sharer; }
    void sharer(WebSocketSession sharer) { this.sharer = sharer; }
    public Map<String, WebSocketSession> viewers() { return viewers; }
    public Instant createdAt() { return createdAt; }
    public State state() { return state; }
    public void state(State state) { this.state = state; }
}
