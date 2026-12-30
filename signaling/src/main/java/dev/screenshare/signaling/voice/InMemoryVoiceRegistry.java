package dev.screenshare.signaling.voice;

import dev.screenshare.signaling.VoiceProperties;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;

/**
 * Bản trong RAM. Dùng MỘT khoá cho cả sổ: mỗi kênh ≤ 6 người, mỗi thao tác chỉ vài chục dòng → tranh chấp không
 * đáng kể, đổi lại đúng-ngay-từ-đầu (không phải suy luận về nhiều khoá). Server restart là sổ rỗng, kênh lấy lại từ
 * config; client gửi lại voice-join là vào được (VD4).
 */
@Component
public class InMemoryVoiceRegistry implements VoiceRegistry {

    private static final Pattern CHANNEL_ID = Pattern.compile("[a-z0-9_-]{1,32}");

    /** Một thành viên. Chỉ đọc/ghi khi đang giữ khoá của registry. */
    private static final class Entry {
        final String username;
        WebSocketSession session;
        boolean muted;
        boolean deafened;
        boolean connected = true;
        /** Đang stream màn hình trong kênh (Go Live). Giữ nguyên khi rớt vào grace: video P2P vẫn chạy. */
        boolean live;
        /** Những người đang xem stream của entry này (chỉ có nghĩa khi live). */
        final Set<String> watchers = new LinkedHashSet<>();
        /** Streamer mà entry này đang xem (mỗi người chỉ xem MỘT stream), null nếu không xem. */
        String watching;
        /** Tăng mỗi khi đổi chủ session / rớt kết nối: hẹn giờ cũ không thể xoá nhầm bản mới. */
        long generation;

        Entry(String username, WebSocketSession session) {
            this.username = username;
            this.session = session;
        }

        Member view() {
            return new Member(username, muted, deafened, connected, live, live ? watchers.size() : 0);
        }
    }

    private final Object lock = new Object();
    /** Bộ đếm generation TOÀN SỔ (không theo từng entry): entry mới ở kênh khác không thể trùng số với hẹn giờ grace cũ của cùng username. */
    private long generationSeq;
    private final int maxMembers;
    private final int maxWatchers;
    /** channelId → (username → entry), LinkedHashMap giữ thứ tự vào kênh. */
    private final Map<String, LinkedHashMap<String, Entry>> channels = new LinkedHashMap<>();
    /** username → channelId (mỗi người chỉ ở một kênh). */
    private final Map<String, String> channelOfUser = new HashMap<>();

    public InMemoryVoiceRegistry(VoiceProperties props) {
        this.maxMembers = props.maxMembers();
        this.maxWatchers = props.maxStreamWatchers();
        for (VoiceProperties.Server server : props.servers()) {
            for (VoiceProperties.Channel c : server.channels()) {
                if (c.id() == null || !CHANNEL_ID.matcher(c.id()).matches()) {
                    throw new IllegalStateException("voice.servers: id kênh không hợp lệ '" + c.id()
                            + "' (chỉ a-z 0-9 _ -, dài 1–32)");
                }
                // Id kênh là duy nhất TOÀN HỆ THỐNG: voice-join chỉ mang id kênh, không mang id server.
                if (channels.putIfAbsent(c.id(), new LinkedHashMap<>()) != null) {
                    throw new IllegalStateException("voice.servers: id kênh bị trùng '" + c.id()
                            + "' (id kênh phải duy nhất giữa mọi server)");
                }
            }
        }
    }

    @Override
    public boolean channelExists(String channel) {
        return channels.containsKey(channel); // map không đổi sau constructor
    }

    @Override
    public JoinResult join(String channel, String username, WebSocketSession session, Boolean muted,
            Boolean deafened) {
        synchronized (lock) {
            LinkedHashMap<String, Entry> target = channels.get(channel);
            if (target == null) return new JoinResult.NotFound();

            Entry existing = lookup(username);
            boolean sameChannel = existing != null && channel.equals(channelOfUser.get(username));

            // Cùng session vào lại đúng kênh: idempotent, KHÔNG báo ai, chỉ gửi lại snapshot.
            if (sameChannel && existing.session == session && existing.connected) {
                return new JoinResult.Joined(channel, existing.view(), othersOf(target, username), List.of(), null,
                        null, true, List.of());
            }

            // Kiểm tra đầy TRƯỚC khi rời kênh cũ: vào kênh đầy thất bại thì người dùng vẫn ở kênh cũ.
            int others = target.size() - (sameChannel ? 1 : 0);
            if (others >= maxMembers) return new JoinResult.Full();

            // Session cũ còn mở của cùng username → bị thay (4001). Thành viên đang grace (connected=false)
            // không có session mở nên không có gì để đóng.
            WebSocketSession replaced = existing != null && existing.connected && existing.session != session
                    ? existing.session : null;

            Left left = null;
            List<StreamEvent> streamEvents = new ArrayList<>();
            Entry entry;
            if (sameChannel) {
                // Vào lại / bị thay trong cùng kênh: giữ nguyên vị trí (thứ tự vào kênh) và đổi chủ session.
                entry = existing;
                entry.session = session;
                entry.connected = true;
                entry.generation = ++generationSeq;
                // Tab mới thay tab cũ: tab mới không có peer nào nên stream cũ (cả hai vai) chết theo. Còn vào lại
                // trong grace (replaced == null) thì peer vẫn sống: GIỮ nguyên live + watchers.
                if (replaced != null) cleanupStreamsLocked(entry, target, streamEvents);
                // Thay session (tab mới) → trạng thái theo tin vào mới (mặc định false); vào lại trong grace
                // mà tin không nói gì thì giữ trạng thái cũ.
                if (replaced != null) {
                    entry.muted = Boolean.TRUE.equals(muted);
                    entry.deafened = Boolean.TRUE.equals(deafened);
                } else {
                    if (muted != null) entry.muted = muted;
                    if (deafened != null) entry.deafened = deafened;
                }
            } else {
                if (existing != null) {
                    // Sang kênh khác = rời kênh cũ + vào kênh mới, trong cùng một bước atomic.
                    left = removeLocked(existing.username);
                }
                entry = new Entry(username, session);
                entry.muted = Boolean.TRUE.equals(muted);
                entry.deafened = Boolean.TRUE.equals(deafened);
                target.put(username, entry);
                channelOfUser.put(username, channel);
            }
            // Cả 3 thứ dưới đây lấy trong CÙNG bước khoá: snapshot người khác, danh sách cần báo, trạng thái self.
            // Hai người vào cùng lúc → khoá xếp thứ tự → người sau thấy người trước trong snapshot, người trước
            // nằm trong notify của người sau, và ngược lại không xảy ra: đúng một bên "thấy" bên kia.
            return new JoinResult.Joined(channel, entry.view(), othersOf(target, username),
                    connectedSessionsExcept(target, username), replaced, left, false, streamEvents);
        }
    }

    @Override
    public Optional<Left> leave(String username, WebSocketSession session) {
        synchronized (lock) {
            Entry e = lookup(username);
            if (e == null || e.session != session) return Optional.empty();
            return Optional.of(removeLocked(username));
        }
    }

    @Override
    public KickResult kick(String by, WebSocketSession session, String target) {
        synchronized (lock) {
            Entry admin = activeLocked(by, session);
            if (admin == null) return new KickResult.NotInChannel();
            String ch = channelOfUser.get(by);
            Entry t = target == null || target.equals(by) ? null : channels.get(ch).get(target);
            if (t == null) return new KickResult.NoTarget();
            WebSocketSession targetSession = t.session; // lấy trước khi xoá
            return new KickResult.Kicked(removeLocked(target), targetSession);
        }
    }

    @Override
    public Optional<Detached> detach(String username, WebSocketSession session) {
        synchronized (lock) {
            Entry e = lookup(username);
            // Session đã bị thay (hoặc đã rời) thì lúc nó đóng KHÔNG được động tới thành viên của session mới.
            if (e == null || e.session != session || !e.connected) return Optional.empty();
            e.connected = false;
            e.generation = ++generationSeq;
            return Optional.of(new Detached(channelOfUser.get(username), username, e.generation));
        }
    }

    @Override
    public Optional<Left> expire(String username, long generation) {
        synchronized (lock) {
            Entry e = lookup(username);
            if (e == null || e.connected || e.generation != generation) return Optional.empty();
            return Optional.of(removeLocked(username));
        }
    }

    // ------------------------------------------------------------------------------------------- stream

    @Override
    public StreamResult startStream(String username, WebSocketSession session) {
        synchronized (lock) {
            Entry e = activeLocked(username, session);
            if (e == null) return new StreamResult.NotInChannel();
            if (e.live) return new StreamResult.Ok(false, List.of());
            e.live = true;
            return new StreamResult.Ok(true, List.of());
        }
    }

    @Override
    public StreamResult stopStream(String username, WebSocketSession session) {
        synchronized (lock) {
            Entry e = activeLocked(username, session);
            if (e == null) return new StreamResult.NotInChannel();
            if (!e.live) return new StreamResult.Ok(false, List.of());
            List<StreamEvent> events = new ArrayList<>();
            endStreamLocked(e, channels.get(channelOfUser.get(username)), events);
            return new StreamResult.Ok(true, events);
        }
    }

    @Override
    public StreamResult watch(String username, WebSocketSession session, String streamer, ViewRequest view) {
        synchronized (lock) {
            Entry e = activeLocked(username, session);
            if (e == null) return new StreamResult.NotInChannel();
            if (streamer == null || streamer.equals(username)) return new StreamResult.Bad();
            LinkedHashMap<String, Entry> members = channels.get(channelOfUser.get(username));
            Entry s = members.get(streamer);
            // Streamer đang grace (connected=false) không nhận được watcher-joined để mà offer → coi như chưa xem được.
            if (s == null || !s.live || !s.connected) return new StreamResult.NotLive();
            if (streamer.equals(e.watching)) return new StreamResult.Ok(false, List.of()); // đã xem rồi
            // Kiểm tra đầy TRƯỚC khi bỏ stream cũ: đổi sang stream đầy thất bại thì vẫn xem tiếp stream cũ.
            if (s.watchers.size() >= maxWatchers) return new StreamResult.Full();
            List<StreamEvent> events = new ArrayList<>();
            unwatchLocked(e, members, events);
            s.watchers.add(username);
            e.watching = streamer;
            events.add(new StreamEvent(StreamEvent.Kind.WATCHER_JOINED, s.session, username, view));
            return new StreamResult.Ok(true, events);
        }
    }

    @Override
    public StreamResult view(String username, WebSocketSession session, String streamer, ViewRequest view) {
        synchronized (lock) {
            Entry e = activeLocked(username, session);
            if (e == null) return new StreamResult.NotInChannel();
            if (streamer == null || !streamer.equals(e.watching)) return new StreamResult.Ok(false, List.of());
            Entry s = channels.get(channelOfUser.get(username)).get(streamer);
            // Streamer đang grace: bỏ (người xem gửi lại khi thấy họ nối lại).
            if (s == null || !s.connected) return new StreamResult.Ok(false, List.of());
            // changed=false: không đổi gì trong danh sách thành viên → không push voice-servers.
            return new StreamResult.Ok(false,
                    List.of(new StreamEvent(StreamEvent.Kind.WATCHER_VIEW, s.session, username, view)));
        }
    }

    @Override
    public StreamResult unwatch(String username, WebSocketSession session, String streamer) {
        synchronized (lock) {
            Entry e = activeLocked(username, session);
            if (e == null) return new StreamResult.NotInChannel();
            if (streamer == null || !streamer.equals(e.watching)) return new StreamResult.Ok(false, List.of());
            List<StreamEvent> events = new ArrayList<>();
            unwatchLocked(e, channels.get(channelOfUser.get(username)), events);
            return new StreamResult.Ok(true, events);
        }
    }

    @Override
    public Optional<StateChange> setState(String username, WebSocketSession session, boolean muted,
            boolean deafened) {
        synchronized (lock) {
            Entry e = lookup(username);
            if (e == null || e.session != session || !e.connected) return Optional.empty();
            e.muted = muted;
            e.deafened = deafened;
            String ch = channelOfUser.get(username);
            return Optional.of(new StateChange(ch, e.view(), connectedSessionsExcept(channels.get(ch), username)));
        }
    }

    @Override
    public RelayResult relayTarget(String fromUsername, WebSocketSession from, String toUsername) {
        synchronized (lock) {
            Entry sender = lookup(fromUsername);
            if (sender == null || sender.session != from || !sender.connected) return new RelayResult.NotInChannel();
            Entry dest = toUsername == null || toUsername.equals(fromUsername) ? null
                    : channels.get(channelOfUser.get(fromUsername)).get(toUsername);
            if (dest == null || !dest.connected) return new RelayResult.NoTarget();
            return new RelayResult.Target(fromUsername, dest.session);
        }
    }

    @Override
    public Map<String, List<Member>> snapshot() {
        synchronized (lock) {
            Map<String, List<Member>> out = new LinkedHashMap<>();
            channels.forEach((id, members) -> {
                List<Member> list = new ArrayList<>();
                members.values().forEach(e -> list.add(e.view()));
                out.put(id, list);
            });
            return out;
        }
    }

    // ------------------------------------------------------------ helpers (gọi khi đang giữ khoá)

    private Entry lookup(String username) {
        String ch = channelOfUser.get(username);
        return ch == null ? null : channels.get(ch).get(username);
    }

    /** Thành viên đang gắn đúng session này và đang kết nối (cùng điều kiện với setState); không thì null. */
    private Entry activeLocked(String username, WebSocketSession session) {
        Entry e = lookup(username);
        return e == null || e.session != session || !e.connected ? null : e;
    }

    private Left removeLocked(String username) {
        String ch = channelOfUser.remove(username);
        LinkedHashMap<String, Entry> members = channels.get(ch);
        // Dọn stream TRƯỚC khi xoá khỏi map: cần tra được watcher / streamer cùng kênh để báo.
        List<StreamEvent> streamEvents = new ArrayList<>();
        cleanupStreamsLocked(members.get(username), members, streamEvents);
        members.remove(username);
        return new Left(ch, username, connectedSessionsExcept(members, username), streamEvents);
    }

    /** Dọn cả hai vai của một thành viên (rời kênh / bị thay): hết stream của họ và thôi xem stream họ đang xem. */
    private void cleanupStreamsLocked(Entry e, Map<String, Entry> members, List<StreamEvent> out) {
        endStreamLocked(e, members, out);
        unwatchLocked(e, members, out);
    }

    /** Kết thúc stream của e: mỗi watcher đang kết nối nhận ENDED, và mọi watcher bị xoá trạng thái đang xem. */
    private void endStreamLocked(Entry e, Map<String, Entry> members, List<StreamEvent> out) {
        if (!e.live) return;
        for (String w : e.watchers) {
            Entry we = members.get(w);
            if (we == null) continue;
            we.watching = null;
            if (we.connected) out.add(new StreamEvent(StreamEvent.Kind.ENDED, we.session, e.username));
        }
        e.watchers.clear();
        e.live = false;
    }

    /** e thôi xem stream hiện tại (nếu có): streamer nhận WATCHER_LEFT nếu đang kết nối. */
    private void unwatchLocked(Entry e, Map<String, Entry> members, List<StreamEvent> out) {
        if (e.watching == null) return;
        Entry s = members.get(e.watching);
        e.watching = null;
        if (s == null) return;
        s.watchers.remove(e.username);
        if (s.connected) out.add(new StreamEvent(StreamEvent.Kind.WATCHER_LEFT, s.session, e.username));
    }

    private static List<Member> othersOf(Map<String, Entry> members, String self) {
        List<Member> out = new ArrayList<>();
        members.forEach((u, e) -> {
            if (!u.equals(self)) out.add(e.view());
        });
        return out;
    }

    private static List<WebSocketSession> connectedSessionsExcept(Map<String, Entry> members, String self) {
        List<WebSocketSession> out = new ArrayList<>();
        members.forEach((u, e) -> {
            if (!u.equals(self) && e.connected) out.add(e.session);
        });
        return out;
    }
}
