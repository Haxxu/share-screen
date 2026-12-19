package dev.screenshare.signaling.voice;

import dev.screenshare.signaling.VoiceProperties;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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
        /** Tăng mỗi khi đổi chủ session / rớt kết nối: hẹn giờ cũ không thể xoá nhầm bản mới. */
        long generation;

        Entry(String username, WebSocketSession session) {
            this.username = username;
            this.session = session;
        }

        Member view() {
            return new Member(username, muted, deafened, connected);
        }
    }

    private final Object lock = new Object();
    private final int maxMembers;
    /** channelId → (username → entry), LinkedHashMap giữ thứ tự vào kênh. */
    private final Map<String, LinkedHashMap<String, Entry>> channels = new LinkedHashMap<>();
    /** username → channelId (mỗi người chỉ ở một kênh). */
    private final Map<String, String> channelOfUser = new HashMap<>();

    public InMemoryVoiceRegistry(VoiceProperties props) {
        this.maxMembers = props.maxMembers();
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
                        null, true);
            }

            // Kiểm tra đầy TRƯỚC khi rời kênh cũ: vào kênh đầy thất bại thì người dùng vẫn ở kênh cũ.
            int others = target.size() - (sameChannel ? 1 : 0);
            if (others >= maxMembers) return new JoinResult.Full();

            // Session cũ còn mở của cùng username → bị thay (4001). Thành viên đang grace (connected=false)
            // không có session mở nên không có gì để đóng.
            WebSocketSession replaced = existing != null && existing.connected && existing.session != session
                    ? existing.session : null;

            Left left = null;
            Entry entry;
            if (sameChannel) {
                // Vào lại / bị thay trong cùng kênh: giữ nguyên vị trí (thứ tự vào kênh) và đổi chủ session.
                entry = existing;
                entry.session = session;
                entry.connected = true;
                entry.generation++;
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
                    connectedSessionsExcept(target, username), replaced, left, false);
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
    public Optional<Detached> detach(String username, WebSocketSession session) {
        synchronized (lock) {
            Entry e = lookup(username);
            // Session đã bị thay (hoặc đã rời) thì lúc nó đóng KHÔNG được động tới thành viên của session mới.
            if (e == null || e.session != session || !e.connected) return Optional.empty();
            e.connected = false;
            e.generation++;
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

    private Left removeLocked(String username) {
        String ch = channelOfUser.remove(username);
        LinkedHashMap<String, Entry> members = channels.get(ch);
        members.remove(username);
        return new Left(ch, username, connectedSessionsExcept(members, username));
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
