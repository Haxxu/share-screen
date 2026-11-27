package dev.screenshare.signaling.room;

import java.util.Optional;
import org.springframework.web.socket.WebSocketSession;

/**
 * Nơi giữ các phòng. Là interface để sau này đổi implement (vd: nhiều instance → Redis pub/sub)
 * mà không sửa handler (DESIGN #8, D3). MVP: {@link InMemoryRoomRegistry}.
 */
public interface RoomRegistry {

    Room create(WebSocketSession sharer);

    /**
     * Tạo lại phòng với ĐÚNG mã cũ (GĐ6: server vừa restart, mất hết phòng trong RAM).
     * Nhờ vậy link người xem đang cầm vẫn dùng được. Rỗng nếu mã đó đang có phòng.
     */
    Optional<Room> recreate(String code, String ownerToken, WebSocketSession sharer);

    Optional<Room> find(String code);

    /** Check "phòng còn chỗ" + thêm viewer trong MỘT bước atomic (DESIGN #25). */
    JoinResult join(String code, String viewerId, WebSocketSession session);

    /** Chỉ xoá nếu viewerId vẫn đang trỏ đúng session này (tránh xoá nhầm session MỚI). */
    boolean leave(String code, String viewerId, WebSocketSession session);

    /** Sharer rớt kết nối: giữ phòng, đánh dấu "không có sharer" (GĐ6). Chỉ khi đúng session đó. */
    boolean detachSharer(String code, WebSocketSession sharer);

    /** Sharer quay lại bằng owner token (so sánh hằng thời gian). */
    ResumeResult resume(String code, String ownerToken, WebSocketSession sharer);

    /** Hết thời gian chờ mà sharer vẫn chưa quay lại → xoá phòng. Rỗng nếu sharer đã quay lại. */
    Optional<Room> closeIfAbandoned(String code);

    /** Chỉ chủ phòng mới xoá được phòng. Trả về phòng đã xoá để báo cho viewer. */
    Optional<Room> close(String code, WebSocketSession sharer);

    int size();

    sealed interface JoinResult {
        /** replaced: session cũ của cùng viewerId (nếu có) → handler sẽ đóng nó ("session mới thắng", #13). */
        record Joined(Room room, WebSocketSession replaced) implements JoinResult {}
        record NotFound() implements JoinResult {}
        record Full() implements JoinResult {}
    }

    sealed interface ResumeResult {
        record Resumed(Room room) implements ResumeResult {}
        record NotFound() implements ResumeResult {}
        record Denied() implements ResumeResult {}
    }
}
