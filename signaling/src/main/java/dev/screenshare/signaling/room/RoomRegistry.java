package dev.screenshare.signaling.room;

import java.util.Optional;
import org.springframework.web.socket.WebSocketSession;

/**
 * Nơi giữ các phòng. Là interface để sau này đổi implement (vd: nhiều instance → Redis pub/sub)
 * mà không sửa handler (DESIGN #8, D3). MVP: {@link InMemoryRoomRegistry}.
 */
public interface RoomRegistry {

    Room create(WebSocketSession sharer);

    Optional<Room> find(String code);

    /** Check "phòng còn chỗ" + thêm viewer trong MỘT bước atomic (DESIGN #25). */
    JoinResult join(String code, String viewerId, WebSocketSession session);

    /** Chỉ xoá nếu viewerId vẫn đang trỏ đúng session này (tránh xoá nhầm session MỚI). */
    boolean leave(String code, String viewerId, WebSocketSession session);

    /** Chỉ chủ phòng mới xoá được phòng. Trả về phòng đã xoá để báo cho viewer. */
    Optional<Room> close(String code, WebSocketSession sharer);

    int size();

    sealed interface JoinResult {
        /** replaced: session cũ của cùng viewerId (nếu có) → handler sẽ đóng nó ("session mới thắng", #13). */
        record Joined(Room room, WebSocketSession replaced) implements JoinResult {}
        record NotFound() implements JoinResult {}
        record Full() implements JoinResult {}
    }
}
