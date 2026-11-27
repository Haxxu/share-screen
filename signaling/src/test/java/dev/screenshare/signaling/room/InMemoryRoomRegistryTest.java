package dev.screenshare.signaling.room;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import dev.screenshare.signaling.SignalingProperties;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketSession;

class InMemoryRoomRegistryTest {

    private InMemoryRoomRegistry registry(int maxViewers) {
        return new InMemoryRoomRegistry(new SignalingProperties(maxViewers, 65536, List.of(), null, null));
    }

    @Test
    void roomCodeIsLongAndUnique() {
        var reg = registry(1);
        var a = reg.create(mock(WebSocketSession.class));
        var b = reg.create(mock(WebSocketSession.class));
        assertThat(a.code()).hasSize(22).isNotEqualTo(b.code());
    }

    /**
     * DESIGN #25: 50 người join CÙNG LÚC vào phòng tối đa 1 người → đúng 1 người vào được.
     * Thử bỏ computeIfPresent trong join() (viết check rồi put riêng) và chạy lại: test sẽ fail thỉnh thoảng.
     */
    @RepeatedTest(20)
    void concurrentJoinsNeverExceedMaxViewers() throws Exception {
        var reg = registry(1);
        Room room = reg.create(mock(WebSocketSession.class));
        int threads = 50;
        CountDownLatch start = new CountDownLatch(1);
        List<Future<RoomRegistry.JoinResult>> results = new ArrayList<>();

        try (ExecutorService pool = Executors.newFixedThreadPool(threads)) {
            for (int i = 0; i < threads; i++) {
                String viewerId = "viewer" + i;
                results.add(pool.submit(() -> {
                    start.await(); // tất cả cùng xuất phát
                    return reg.join(room.code(), viewerId, mock(WebSocketSession.class));
                }));
            }
            start.countDown();
            long joined = 0;
            for (var f : results) {
                if (f.get() instanceof RoomRegistry.JoinResult.Joined) joined++;
            }
            assertThat(joined).isEqualTo(1);
            assertThat(room.viewers()).hasSize(1);
        }
    }

    @Test
    void sameViewerIdReplacesOldSessionInsteadOfFull() {
        var reg = registry(1);
        Room room = reg.create(mock(WebSocketSession.class));
        var oldTab = mock(WebSocketSession.class);
        var newTab = mock(WebSocketSession.class);

        reg.join(room.code(), "v1", oldTab);
        var result = reg.join(room.code(), "v1", newTab);

        assertThat(result).isEqualTo(new RoomRegistry.JoinResult.Joined(room, oldTab));
        // Tab cũ đóng SAU → không được xoá tab mới
        assertThat(reg.leave(room.code(), "v1", oldTab)).isFalse();
        assertThat(room.viewers()).containsEntry("v1", newTab);
    }

    @Test
    void onlyOwnerCanCloseRoom() {
        var reg = registry(1);
        var owner = mock(WebSocketSession.class);
        Room room = reg.create(owner);

        assertThat(reg.close(room.code(), mock(WebSocketSession.class))).isEmpty();
        assertThat(reg.close(room.code(), owner)).contains(room);
        assertThat(reg.find(room.code())).isEmpty();
    }

    // ------------------------------------------------------------- GĐ6: sharer rớt kết nối rồi quay lại

    @Test
    void sharerCanResumeWithOwnerTokenWithinGrace() {
        var reg = registry(1);
        var oldConn = mock(WebSocketSession.class);
        Room room = reg.create(oldConn);
        assertThat(room.ownerToken()).hasSize(22).isNotEqualTo(room.code());

        assertThat(reg.detachSharer(room.code(), oldConn)).isTrue();
        assertThat(room.sharer()).isNull(); // phòng còn, chỉ là chưa có sharer

        var newConn = mock(WebSocketSession.class);
        assertThat(reg.resume(room.code(), room.ownerToken(), newConn))
                .isEqualTo(new RoomRegistry.ResumeResult.Resumed(room));
        assertThat(room.sharer()).isSameAs(newConn);
        // Hết thời gian chờ nhưng sharer đã quay lại → KHÔNG được xoá phòng
        assertThat(reg.closeIfAbandoned(room.code())).isEmpty();
        assertThat(reg.find(room.code())).isPresent();
    }

    @Test
    void wrongOwnerTokenCannotTakeOverRoom() {
        var reg = registry(1);
        Room room = reg.create(mock(WebSocketSession.class));
        var attacker = mock(WebSocketSession.class);

        assertThat(reg.resume(room.code(), "AAAAAAAAAAAAAAAAAAAAAA", attacker))
                .isInstanceOf(RoomRegistry.ResumeResult.Denied.class);
        assertThat(reg.resume(room.code(), null, attacker)).isInstanceOf(RoomRegistry.ResumeResult.Denied.class);
        assertThat(room.sharer()).isNotSameAs(attacker);
    }

    @Test
    void abandonedRoomIsClosedAfterGrace() {
        var reg = registry(1);
        var sharer = mock(WebSocketSession.class);
        Room room = reg.create(sharer);
        reg.detachSharer(room.code(), sharer);

        assertThat(reg.closeIfAbandoned(room.code())).contains(room);
        assertThat(reg.resume(room.code(), room.ownerToken(), sharer))
                .isInstanceOf(RoomRegistry.ResumeResult.NotFound.class);
    }

    @Test
    void oldSharerConnectionClosingLateDoesNotDetachNewOne() {
        var reg = registry(1);
        var oldConn = mock(WebSocketSession.class);
        Room room = reg.create(oldConn);
        var newConn = mock(WebSocketSession.class);
        reg.resume(room.code(), room.ownerToken(), newConn); // F5: tab mới resume trước khi tab cũ kịp đóng

        assertThat(reg.detachSharer(room.code(), oldConn)).isFalse();
        assertThat(room.sharer()).isSameAs(newConn);
    }

    @Test
    void recreateWithSameCodeAfterServerRestartButNeverOverwrite() {
        var reg = registry(1);
        var sharer = mock(WebSocketSession.class);
        // Server mới khởi động: chưa có phòng nào. Sharer tạo lại phòng với mã + token cũ.
        assertThat(reg.recreate("oldCode_0123456789abcd", "oldToken_0123456789abc", sharer)).isPresent();
        assertThat(reg.find("oldCode_0123456789abcd")).isPresent();
        // Mã đang có phòng → không ghi đè
        assertThat(reg.recreate("oldCode_0123456789abcd", "other", mock(WebSocketSession.class))).isEmpty();
    }
}
