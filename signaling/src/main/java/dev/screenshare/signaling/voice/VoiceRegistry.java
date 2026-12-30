package dev.screenshare.signaling.voice;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.web.socket.WebSocketSession;

/**
 * Sổ thành viên các kênh voice. Là interface để sau này đổi implement (nhiều instance → Redis) mà không sửa
 * handler (D3). Mọi thao tác "kiểm tra + sửa + chụp danh sách + quyết định báo ai" là MỘT bước atomic: người gọi
 * nhận kết quả bất biến rồi mới đi gửi tin (gửi có thể chặn tới 5 s nên không được gửi khi đang giữ khoá).
 */
public interface VoiceRegistry {

    /** Ảnh chụp bất biến của một thành viên. connected=false: WebSocket đã rớt, đang trong thời gian chờ (grace). */
    record Member(String username, boolean muted, boolean deafened, boolean connected, boolean live, int watchers) {
        /** Thành viên không stream (live=false, watchers=0). */
        public Member(String username, boolean muted, boolean deafened, boolean connected) {
            this(username, muted, deafened, connected, false, 0);
        }
    }

    /**
     * Một tin liên quan tới stream cần gửi SAU khi nhả khoá. subject: WATCHER_JOINED/WATCHER_LEFT → username người
     * xem; ENDED → username người stream. Registry không biết dạng tin trên dây, handler tự dựng.
     */
    record StreamEvent(Kind kind, WebSocketSession to, String subject, ViewRequest view) {
        public enum Kind { WATCHER_JOINED, WATCHER_LEFT, WATCHER_VIEW, ENDED }

        public StreamEvent(Kind kind, WebSocketSession to, String subject) {
            this(kind, to, subject, null);
        }
    }

    /**
     * Một người đã rời kênh, kèm những session cần được báo (các thành viên còn lại đang kết nối).
     * streamEvents: dọn stream của người này (cả vai người stream lẫn người xem) trong cùng bước atomic.
     */
    record Left(String channel, String username, List<WebSocketSession> recipients, List<StreamEvent> streamEvents) {
        public Left(String channel, String username, List<WebSocketSession> recipients) {
            this(channel, username, recipients, List.of());
        }
    }

    /** Kết quả các thao tác stream (voice-stream-*). */
    sealed interface StreamResult {
        record NotInChannel() implements StreamResult {}

        record NotLive() implements StreamResult {}

        record Full() implements StreamResult {}

        /** Tin sai ngữ nghĩa (vd: tự xem chính mình). */
        record Bad() implements StreamResult {}

        /** @param changed có đổi trạng thái thật không (false = idempotent) → chỉ khi true mới push voice-servers */
        record Ok(boolean changed, List<StreamEvent> events) implements StreamResult {}
    }

    sealed interface JoinResult {
        record NotFound() implements JoinResult {}

        record Full() implements JoinResult {}

        /**
         * @param others     mọi người KHÁC trong kênh tại đúng thời điểm vào (không có self), theo thứ tự vào kênh
         * @param recipients những session cần nhận voice-member-joined (rỗng khi chỉ là vào lại idempotent)
         * @param replaced   session CŨ của cùng username vẫn đang mở (người này vào từ tab khác) → phải đóng 4001
         * @param left       kênh cũ vừa rời (nếu đang ở kênh khác), để báo voice-member-left
         * @param idempotent cùng session vào lại đúng kênh đang ở: chỉ gửi lại voice-joined
         * @param streamEvents tab mới thay tab cũ → stream (cả hai vai) của tab cũ bị dọn, cần báo người liên quan
         */
        record Joined(String channel, Member self, List<Member> others, List<WebSocketSession> recipients,
                WebSocketSession replaced, Left left, boolean idempotent, List<StreamEvent> streamEvents)
                implements JoinResult {}
    }

    sealed interface RelayResult {
        record NotInChannel() implements RelayResult {}

        record NoTarget() implements RelayResult {}

        record Target(String from, WebSocketSession session) implements RelayResult {}
    }

    /** Kết quả Kick: người bị kick bị gỡ như voice-leave; target = session cần nhận voice-kicked. */
    sealed interface KickResult {
        record NotInChannel() implements KickResult {}

        /** Đích không ở cùng kênh với người kick. */
        record NoTarget() implements KickResult {}

        record Kicked(Left left, WebSocketSession target) implements KickResult {}
    }

    /** Kết quả đổi mic/tai nghe: kênh + những session khác cần được báo. */
    record StateChange(String channel, Member self, List<WebSocketSession> recipients) {}

    /** WebSocket vừa rớt: thành viên giữ chỗ với generation để lúc hết hạn biết còn đúng "bản" này không. */
    record Detached(String channel, String username, long generation) {}

    /** @param muted/deafened trạng thái khởi tạo; null = giữ trạng thái cũ (vào lại trong grace) hoặc false */
    JoinResult join(String channel, String username, WebSocketSession session, Boolean muted, Boolean deafened);

    /** Rời ngay (voice-leave). Chỉ khi username đang gắn đúng session này. */
    Optional<Left> leave(String username, WebSocketSession session);

    /** Gỡ `target` khỏi kênh của `by` (phải cùng kênh), dọn stream y như rời kênh. Quyền admin do handler kiểm. */
    KickResult kick(String by, WebSocketSession session, String target);

    /** WebSocket đóng: giữ chỗ, connected=false. Rỗng nếu session này không còn là chủ của thành viên (đã bị thay). */
    Optional<Detached> detach(String username, WebSocketSession session);

    /** Hết grace: chỉ xoá nếu thành viên VẪN là bản disconnected đó (chưa vào lại, chưa bị thay). */
    Optional<Left> expire(String username, long generation);

    /** Bắt đầu stream trong kênh hiện tại. Idempotent. */
    StreamResult startStream(String username, WebSocketSession session);

    /** Kết thúc stream của chính mình. Idempotent (không live thì Ok không đổi). */
    StreamResult stopStream(String username, WebSocketSession session);

    /**
     * Xem stream của streamer: atomic kiểm tra live + cùng kênh + sức chứa, và bỏ stream đang xem trước đó.
     * view (có thể null: client cũ) đi kèm sự kiện WATCHER_JOINED, registry không lưu.
     */
    StreamResult watch(String username, WebSocketSession session, String streamer, ViewRequest view);

    default StreamResult watch(String username, WebSocketSession session, String streamer) {
        return watch(username, session, streamer, null);
    }

    /**
     * Đổi chất lượng xin xem: CHỈ chuyển tiếp nếu người gửi đang xem đúng streamer này ngay lúc này (kiểm trong
     * cùng bước khoá). Không đang xem = tin đến muộn → Ok không có sự kiện.
     */
    StreamResult view(String username, WebSocketSession session, String streamer, ViewRequest view);

    /** Thôi xem. Idempotent. */
    StreamResult unwatch(String username, WebSocketSession session, String streamer);

    Optional<StateChange> setState(String username, WebSocketSession session, boolean muted, boolean deafened);

    /** Tìm session đích để chuyển offer/answer/ice: cả hai phải cùng kênh và đích đang kết nối. */
    RelayResult relayTarget(String fromUsername, WebSocketSession from, String toUsername);

    /** Danh sách thành viên từng kênh (channelId → members), mọi kênh trong config đều có mặt (có thể rỗng). */
    Map<String, List<Member>> snapshot();

    boolean channelExists(String channel);
}
