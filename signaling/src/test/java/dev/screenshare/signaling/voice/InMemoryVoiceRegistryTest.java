package dev.screenshare.signaling.voice;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import dev.screenshare.signaling.VoiceProperties;
import dev.screenshare.signaling.voice.VoiceRegistry.JoinResult;
import dev.screenshare.signaling.voice.VoiceRegistry.Member;
import dev.screenshare.signaling.voice.VoiceRegistry.RelayResult;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketSession;

class InMemoryVoiceRegistryTest {

    private static VoiceProperties props(int max, VoiceProperties.Server... servers) {
        return new VoiceProperties(Map.of(), null, Duration.ofDays(1), true, max, 3, Duration.ofSeconds(20),
                List.of(servers), null, null);
    }

    private static VoiceProperties.Server server(String id, String... channels) {
        List<VoiceProperties.Channel> list = new ArrayList<>();
        for (String c : channels) list.add(new VoiceProperties.Channel(c, c));
        return new VoiceProperties.Server(id, id, list);
    }

    private static InMemoryVoiceRegistry registry(int max) {
        return new InMemoryVoiceRegistry(props(max, server("home", "general", "game"), server("other", "music")));
    }

    private static WebSocketSession ws() {
        return mock(WebSocketSession.class);
    }

    private static JoinResult.Joined joined(JoinResult r) {
        assertThat(r).isInstanceOf(JoinResult.Joined.class);
        return (JoinResult.Joined) r;
    }

    private static List<String> names(List<Member> members) {
        return members.stream().map(Member::username).toList();
    }

    @Test
    void duplicateOrBadChannelIdsFailAtStartup() {
        assertThatThrownBy(() -> new InMemoryVoiceRegistry(props(6, server("a", "x"), server("b", "x"))))
                .hasMessageContaining("trùng").hasMessageContaining("'x'");
        assertThatThrownBy(() -> new InMemoryVoiceRegistry(props(6, server("a", "Bad Id"))))
                .hasMessageContaining("không hợp lệ");
    }

    @Test
    void snapshotExcludesSelfAndKeepsJoinOrder() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        var ja = joined(reg.join("general", "alice", a, null, null));
        assertThat(ja.others()).isEmpty();
        assertThat(ja.recipients()).isEmpty();
        var jb = joined(reg.join("general", "bob", b, true, null));
        assertThat(names(jb.others())).containsExactly("alice");
        assertThat(jb.recipients()).containsExactly(a);
        assertThat(jb.self().muted()).isTrue();
        var jc = joined(reg.join("general", "carol", c, null, null));
        assertThat(names(jc.others())).containsExactly("alice", "bob");
        assertThat(jc.recipients()).containsExactly(a, b);
        assertThat(names(reg.snapshot().get("general"))).containsExactly("alice", "bob", "carol");
        assertThat(reg.snapshot().get("game")).isEmpty();
    }

    @Test
    void unknownChannelAndFullChannel() {
        var reg = registry(2);
        assertThat(reg.join("nope", "alice", ws(), null, null)).isInstanceOf(JoinResult.NotFound.class);
        joined(reg.join("general", "alice", ws(), null, null));
        joined(reg.join("general", "bob", ws(), null, null));
        assertThat(reg.join("general", "carol", ws(), null, null)).isInstanceOf(JoinResult.Full.class);
        // Vào kênh đầy thất bại thì người đó KHÔNG bị mất chỗ ở kênh cũ.
        joined(reg.join("game", "carol", ws(), null, null));
        var carol2 = ws();
        assertThat(reg.join("general", "carol", carol2, null, null)).isInstanceOf(JoinResult.Full.class);
        assertThat(names(reg.snapshot().get("game"))).containsExactly("carol");
    }

    @Test
    void movingBetweenChannelsLeavesTheOldOne() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b, null, null));
        var move = joined(reg.join("game", "bob", b, null, null));
        assertThat(move.left().channel()).isEqualTo("general");
        assertThat(move.left().username()).isEqualTo("bob");
        assertThat(move.left().recipients()).containsExactly(a);
        assertThat(move.replaced()).isNull(); // cùng session: không đóng ai
        assertThat(names(reg.snapshot().get("general"))).containsExactly("alice");
        assertThat(names(reg.snapshot().get("game"))).containsExactly("bob");
    }

    @Test
    void rejoinFromSameSessionIsIdempotent() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b, null, null));
        var again = joined(reg.join("general", "bob", b, null, null));
        assertThat(again.idempotent()).isTrue();
        assertThat(again.recipients()).isEmpty();
        assertThat(names(again.others())).containsExactly("alice");
        assertThat(reg.snapshot().get("general")).hasSize(2);
    }

    @Test
    void joiningFromSecondSessionReplacesTheFirst() {
        var reg = registry(6);
        var s1 = ws();
        var s2 = ws();
        var other = ws();
        joined(reg.join("general", "alice", other, null, null));
        joined(reg.join("general", "bob", s1, true, null));
        var r = joined(reg.join("general", "bob", s2, null, null));
        assertThat(r.replaced()).isSameAs(s1);
        assertThat(r.recipients()).containsExactly(other);
        assertThat(r.self().muted()).isFalse(); // lấy theo tin vào mới (mặc định false)
        assertThat(reg.snapshot().get("general")).hasSize(2);
        // Session cũ đóng sau đó: KHÔNG được động tới thành viên của session mới.
        assertThat(reg.detach("bob", s1)).isEmpty();
        assertThat(reg.leave("bob", s1)).isEmpty();
        assertThat(reg.snapshot().get("general")).extracting(Member::connected).containsOnly(true);
    }

    @Test
    void stateChangeIsStoredAndOnlyOwnerSessionMayChangeIt() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b, null, null));
        var change = reg.setState("bob", b, true, true).orElseThrow();
        assertThat(change.recipients()).containsExactly(a);
        assertThat(reg.snapshot().get("general").get(1)).isEqualTo(new Member("bob", true, true, true));
        assertThat(reg.setState("bob", ws(), false, false)).isEmpty();
        assertThat(reg.setState("nobody", ws(), false, false)).isEmpty();
    }

    @Test
    void relayOnlyBetweenConnectedMembersOfTheSameChannel() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b, null, null));
        joined(reg.join("game", "carol", c, null, null));
        assertThat(reg.relayTarget("alice", a, "bob")).isEqualTo(new RelayResult.Target("alice", b));
        assertThat(reg.relayTarget("alice", a, "carol")).isInstanceOf(RelayResult.NoTarget.class);
        assertThat(reg.relayTarget("alice", a, "alice")).isInstanceOf(RelayResult.NoTarget.class);
        assertThat(reg.relayTarget("alice", ws(), "bob")).isInstanceOf(RelayResult.NotInChannel.class);
        assertThat(reg.relayTarget("zed", a, "bob")).isInstanceOf(RelayResult.NotInChannel.class);
        reg.detach("bob", b);
        assertThat(reg.relayTarget("alice", a, "bob")).isInstanceOf(RelayResult.NoTarget.class);
    }

    @Test
    void explicitLeaveRemovesImmediately() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b, null, null));
        var left = reg.leave("bob", b).orElseThrow();
        assertThat(left.recipients()).containsExactly(a);
        assertThat(reg.leave("bob", b)).isEmpty();
        assertThat(names(reg.snapshot().get("general"))).containsExactly("alice");
    }

    @Test
    void graceExpiryRemovesOnlyTheStaleEntry() {
        var reg = registry(6);
        var a = ws();
        var b1 = ws();
        var b2 = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b1, null, null));

        var d1 = reg.detach("bob", b1).orElseThrow();
        assertThat(reg.snapshot().get("general").get(1).connected()).isFalse();
        assertThat(reg.detach("bob", b1)).isEmpty(); // đã rớt rồi

        // Vào lại trong grace → hẹn giờ cũ phải vô hiệu.
        var rejoin = joined(reg.join("general", "bob", b2, null, null));
        assertThat(rejoin.replaced()).isNull(); // session cũ đã đóng, không có gì để đóng
        assertThat(reg.expire("bob", d1.generation())).isEmpty();
        assertThat(reg.snapshot().get("general")).hasSize(2);

        // Rớt lần nữa: chỉ hẹn giờ của LẦN NÀY mới xoá được.
        var d2 = reg.detach("bob", b2).orElseThrow();
        assertThat(d2.generation()).isNotEqualTo(d1.generation());
        assertThat(reg.expire("bob", d1.generation())).isEmpty();
        var left = reg.expire("bob", d2.generation()).orElseThrow();
        assertThat(left.recipients()).containsExactly(a);
        assertThat(names(reg.snapshot().get("general"))).containsExactly("alice");
    }

    @Test
    void rejoinWithinGraceReattachesAndKeepsState() {
        var reg = registry(6);
        var a = ws();
        var b1 = ws();
        var b2 = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b1, true, true));
        reg.detach("bob", b1);
        var r = joined(reg.join("general", "bob", b2, null, null));
        assertThat(r.self()).isEqualTo(new Member("bob", true, true, true));
        assertThat(r.recipients()).containsExactly(a);
        assertThat(names(r.others())).containsExactly("alice");
        assertThat(reg.relayTarget("alice", a, "bob")).isEqualTo(new RelayResult.Target("alice", b2));
    }

    @Test
    void rejoiningADifferentChannelDuringGraceIsLeavePlusJoin() {
        var reg = registry(6);
        var a = ws();
        var b1 = ws();
        var b2 = ws();
        joined(reg.join("general", "alice", a, null, null));
        joined(reg.join("general", "bob", b1, null, null));
        var d = reg.detach("bob", b1).orElseThrow();
        var r = joined(reg.join("game", "bob", b2, null, null));
        assertThat(r.left().channel()).isEqualTo("general");
        assertThat(r.left().recipients()).containsExactly(a);
        assertThat(reg.expire("bob", d.generation())).isEmpty(); // đã là thành viên mới của kênh khác
        assertThat(names(reg.snapshot().get("game"))).containsExactly("bob");
    }

    /**
     * 6 người vào CÙNG LÚC, lặp 50 lần: mỗi cặp phải có ĐÚNG MỘT bên thấy bên kia trong snapshot
     * (bên thấy = bên gửi offer) → không bao giờ 2 bên cùng offer (glare) hay cùng chờ (đứng hình).
     */
    @Test
    void simultaneousJoinersGiveExactlyOneOffererPerPair() throws Exception {
        int n = 6;
        ExecutorService pool = Executors.newFixedThreadPool(n);
        try {
            for (int round = 0; round < 50; round++) {
                var reg = registry(n);
                CountDownLatch go = new CountDownLatch(1);
                List<Future<JoinResult.Joined>> futures = new ArrayList<>();
                for (int i = 0; i < n; i++) {
                    String user = "u" + i;
                    var session = ws();
                    futures.add(pool.submit(() -> {
                        go.await();
                        return joined(reg.join("general", user, session, null, null));
                    }));
                }
                go.countDown();
                Map<String, Set<String>> saw = new java.util.HashMap<>();
                for (int i = 0; i < n; i++) {
                    var j = futures.get(i).get();
                    saw.put("u" + i, new HashSet<>(names(j.others())));
                }
                assertThat(reg.snapshot().get("general")).hasSize(n);
                for (int x = 0; x < n; x++) {
                    for (int y = x + 1; y < n; y++) {
                        boolean xSawY = saw.get("u" + x).contains("u" + y);
                        boolean ySawX = saw.get("u" + y).contains("u" + x);
                        assertThat(xSawY ^ ySawX).as("round %d pair u%d/u%d", round, x, y).isTrue();
                    }
                }
            }
        } finally {
            pool.shutdownNow();
        }
    }

    // ------------------------------------------------------------------------------------------- stream (V4)

    private static VoiceRegistry.StreamResult.Ok ok(VoiceRegistry.StreamResult r) {
        assertThat(r).isInstanceOf(VoiceRegistry.StreamResult.Ok.class);
        return (VoiceRegistry.StreamResult.Ok) r;
    }

    private static Member member(VoiceRegistry reg, String channel, String user) {
        return reg.snapshot().get(channel).stream().filter(m -> m.username().equals(user)).findFirst().orElseThrow();
    }

    private static List<String> kinds(List<VoiceRegistry.StreamEvent> evs) {
        return evs.stream().map(e -> e.kind() + ":" + e.subject()).toList();
    }

    @Test
    void startStopAreIdempotentAndRequireChannel() {
        var reg = registry(6);
        var a = ws();
        assertThat(reg.startStream("alice", a)).isInstanceOf(VoiceRegistry.StreamResult.NotInChannel.class);
        reg.join("general", "alice", a, null, null);
        assertThat(ok(reg.stopStream("alice", a)).changed()).isFalse(); // chưa live: không đổi
        assertThat(ok(reg.startStream("alice", a)).changed()).isTrue();
        assertThat(ok(reg.startStream("alice", a)).changed()).isFalse();
        assertThat(member(reg, "general", "alice").live()).isTrue();
        assertThat(ok(reg.stopStream("alice", a)).changed()).isTrue();
        assertThat(member(reg, "general", "alice").live()).isFalse();
        assertThat(ok(reg.stopStream("alice", a)).changed()).isFalse();
    }

    @Test
    void watchRequiresLiveSameChannelAndNotSelf() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.join("game", "carol", c, null, null);
        assertThat(reg.watch("bob", b, "alice")).isInstanceOf(VoiceRegistry.StreamResult.NotLive.class);
        reg.startStream("alice", a);
        assertThat(reg.watch("carol", c, "alice")).isInstanceOf(VoiceRegistry.StreamResult.NotLive.class); // khác kênh
        assertThat(reg.watch("alice", a, "alice")).isInstanceOf(VoiceRegistry.StreamResult.Bad.class);
        assertThat(reg.watch("bob", b, "nobody")).isInstanceOf(VoiceRegistry.StreamResult.NotLive.class);
        assertThat(reg.watch("ghost", ws(), "alice")).isInstanceOf(VoiceRegistry.StreamResult.NotInChannel.class);
        var r = ok(reg.watch("bob", b, "alice"));
        assertThat(r.changed()).isTrue();
        assertThat(r.events()).containsExactly(
                new VoiceRegistry.StreamEvent(VoiceRegistry.StreamEvent.Kind.WATCHER_JOINED, a, "bob"));
        assertThat(member(reg, "general", "alice").watchers()).isEqualTo(1);
        var again = ok(reg.watch("bob", b, "alice")); // idempotent
        assertThat(again.changed()).isFalse();
        assertThat(again.events()).isEmpty();
        assertThat(member(reg, "general", "alice").watchers()).isEqualTo(1);
    }

    @Test
    void watcherCapIsEnforcedAndFailedSwitchKeepsOldWatch() {
        var reg = new InMemoryVoiceRegistry(props(6, server("home", "general"))); // cap 3
        var s = new WebSocketSession[6];
        for (int i = 0; i < 6; i++) {
            s[i] = ws();
            reg.join("general", "u" + i, s[i], null, null);
        }
        reg.startStream("u0", s[0]);
        reg.startStream("u1", s[1]);
        for (int i = 2; i <= 4; i++) assertThat(ok(reg.watch("u" + i, s[i], "u0")).changed()).isTrue();
        assertThat(reg.watch("u5", s[5], "u0")).isInstanceOf(VoiceRegistry.StreamResult.Full.class);
        assertThat(member(reg, "general", "u0").watchers()).isEqualTo(3);
        // u5 xem u1, rồi muốn đổi sang u0 (đầy) → thất bại và vẫn xem u1
        ok(reg.watch("u5", s[5], "u1"));
        assertThat(reg.watch("u5", s[5], "u0")).isInstanceOf(VoiceRegistry.StreamResult.Full.class);
        assertThat(member(reg, "general", "u1").watchers()).isEqualTo(1);
    }

    @Test
    void switchingStreamNotifiesTheOldStreamer() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.join("general", "carol", c, null, null);
        reg.startStream("alice", a);
        reg.startStream("bob", b);
        ok(reg.watch("carol", c, "alice"));
        var r = ok(reg.watch("carol", c, "bob"));
        assertThat(r.events()).containsExactly(
                new VoiceRegistry.StreamEvent(VoiceRegistry.StreamEvent.Kind.WATCHER_LEFT, a, "carol"),
                new VoiceRegistry.StreamEvent(VoiceRegistry.StreamEvent.Kind.WATCHER_JOINED, b, "carol"));
        assertThat(member(reg, "general", "alice").watchers()).isZero();
        assertThat(member(reg, "general", "bob").watchers()).isEqualTo(1);
    }

    @Test
    void unwatchAndStopNotifyTheRightPeople() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.join("general", "carol", c, null, null);
        reg.startStream("alice", a);
        ok(reg.watch("bob", b, "alice"));
        ok(reg.watch("carol", c, "alice"));
        assertThat(ok(reg.unwatch("bob", b, "nobody")).changed()).isFalse();
        var u = ok(reg.unwatch("bob", b, "alice"));
        assertThat(kinds(u.events())).containsExactly("WATCHER_LEFT:bob");
        assertThat(u.events().get(0).to()).isSameAs(a);
        assertThat(ok(reg.unwatch("bob", b, "alice")).changed()).isFalse();
        var stop = ok(reg.stopStream("alice", a));
        assertThat(kinds(stop.events())).containsExactly("ENDED:alice");
        assertThat(stop.events().get(0).to()).isSameAs(c); // chỉ carol còn xem
        // carol đã bị xoá trạng thái xem: stream mới của alice không tự có carol
        reg.startStream("alice", a);
        assertThat(member(reg, "general", "alice").watchers()).isZero();
    }

    @Test
    void leaveCleansBothRoles() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        var c = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.join("general", "carol", c, null, null);
        reg.startStream("alice", a);
        reg.startStream("bob", b);
        ok(reg.watch("bob", b, "alice")); // bob vừa stream vừa xem alice
        ok(reg.watch("carol", c, "bob"));
        var left = reg.leave("bob", b).orElseThrow();
        // bob là streamer: carol nhận ended; bob là watcher của alice: alice nhận watcher-left
        assertThat(kinds(left.streamEvents())).containsExactlyInAnyOrder("ENDED:bob", "WATCHER_LEFT:bob");
        assertThat(left.streamEvents().stream().filter(e -> e.kind() == VoiceRegistry.StreamEvent.Kind.ENDED)
                .findFirst().orElseThrow().to()).isSameAs(c);
        assertThat(left.streamEvents().stream().filter(e -> e.kind() == VoiceRegistry.StreamEvent.Kind.WATCHER_LEFT)
                .findFirst().orElseThrow().to()).isSameAs(a);
        assertThat(member(reg, "general", "alice").watchers()).isZero();
    }

    @Test
    void movingToAnotherChannelCleansUpInLeftEvents() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.startStream("alice", a);
        ok(reg.watch("bob", b, "alice"));
        var moved = joined(reg.join("game", "alice", a, null, null));
        assertThat(moved.left()).isNotNull();
        assertThat(kinds(moved.left().streamEvents())).containsExactly("ENDED:alice");
        assertThat(moved.left().streamEvents().get(0).to()).isSameAs(b);
        assertThat(member(reg, "game", "alice").live()).isFalse();
        // bob (watcher) chuyển kênh khi đang xem
        reg.join("general", "carol", ws(), null, null);
        reg.join("general", "alice", a, null, null);
        reg.startStream("alice", a);
        ok(reg.watch("bob", b, "alice"));
        var moved2 = joined(reg.join("game", "bob", b, null, null));
        assertThat(kinds(moved2.left().streamEvents())).containsExactly("WATCHER_LEFT:bob");
        assertThat(moved2.left().streamEvents().get(0).to()).isSameAs(a);
    }

    @Test
    void replacementByNewTabEndsStreamAndWatching() {
        var reg = registry(6);
        var a1 = ws();
        var a2 = ws();
        var b = ws();
        var c1 = ws();
        var c2 = ws();
        reg.join("general", "alice", a1, null, null);
        reg.join("general", "bob", b, null, null);
        reg.join("general", "carol", c1, null, null);
        reg.startStream("alice", a1);
        ok(reg.watch("bob", b, "alice"));
        ok(reg.watch("carol", c1, "alice"));
        var j = joined(reg.join("general", "alice", a2, null, null)); // tab mới thay tab cũ
        assertThat(j.replaced()).isSameAs(a1);
        assertThat(j.streamEvents()).hasSize(2);
        assertThat(kinds(j.streamEvents())).containsOnly("ENDED:alice");
        assertThat(member(reg, "general", "alice").live()).isFalse();
        // carol (watcher) bị thay bởi tab mới: alice không còn live nên không có gì để báo, và carol hết xem
        reg.startStream("alice", a2);
        ok(reg.watch("bob", b, "alice"));
        ok(reg.watch("carol", c1, "alice"));
        var j2 = joined(reg.join("general", "carol", c2, null, null));
        assertThat(kinds(j2.streamEvents())).containsExactly("WATCHER_LEFT:carol");
        assertThat(j2.streamEvents().get(0).to()).isSameAs(a2);
    }

    @Test
    void graceKeepsStreamAndExpiryEndsIt() {
        var reg = registry(6);
        var a1 = ws();
        var a2 = ws();
        var b = ws();
        reg.join("general", "alice", a1, null, null);
        reg.join("general", "bob", b, null, null);
        reg.startStream("alice", a1);
        ok(reg.watch("bob", b, "alice"));
        var d = reg.detach("alice", a1).orElseThrow();
        assertThat(member(reg, "general", "alice").live()).isTrue();
        assertThat(member(reg, "general", "alice").watchers()).isEqualTo(1);
        // trong grace người mới không xem được (streamer không nhận watcher-joined)
        reg.join("general", "carol", ws(), null, null);
        // rejoin trong grace giữ nguyên live + watchers, không có sự kiện dọn
        var j = joined(reg.join("general", "alice", a2, null, null));
        assertThat(j.replaced()).isNull();
        assertThat(j.streamEvents()).isEmpty();
        assertThat(member(reg, "general", "alice").live()).isTrue();
        assertThat(member(reg, "general", "alice").watchers()).isEqualTo(1);
        assertThat(reg.expire("alice", d.generation())).isEmpty();
        // rớt lần nữa rồi hết hạn: watcher nhận ended
        var d2 = reg.detach("alice", a2).orElseThrow();
        var left = reg.expire("alice", d2.generation()).orElseThrow();
        assertThat(kinds(left.streamEvents())).containsExactly("ENDED:alice");
        assertThat(left.streamEvents().get(0).to()).isSameAs(b);
    }

    @Test
    void watcherInGraceStaysWatcherUntilExpiry() {
        var reg = registry(6);
        var a = ws();
        var b = ws();
        reg.join("general", "alice", a, null, null);
        reg.join("general", "bob", b, null, null);
        reg.startStream("alice", a);
        ok(reg.watch("bob", b, "alice"));
        var d = reg.detach("bob", b).orElseThrow();
        assertThat(member(reg, "general", "alice").watchers()).isEqualTo(1);
        var left = reg.expire("bob", d.generation()).orElseThrow();
        assertThat(kinds(left.streamEvents())).containsExactly("WATCHER_LEFT:bob");
        assertThat(left.streamEvents().get(0).to()).isSameAs(a);
        assertThat(member(reg, "general", "alice").watchers()).isZero();
        // streamer đang grace: người mới không xem được (không có ai nhận watcher-joined)
        reg.join("general", "bob", b, null, null);
        ok(reg.watch("bob", b, "alice"));
        reg.detach("alice", a);
        var dv = ws();
        reg.join("general", "dave", dv, null, null);
        assertThat(reg.watch("dave", dv, "alice")).isInstanceOf(VoiceRegistry.StreamResult.NotLive.class);
    }

    @Test
    void sixWatchersRacingForCapOfThreeExactlyThreeWin() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            for (int round = 0; round < 50; round++) {
                var reg = new InMemoryVoiceRegistry(props(7, server("home", "general"))); // cap 3
                var streamer = ws();
                reg.join("general", "streamer", streamer, null, null);
                reg.startStream("streamer", streamer);
                var sessions = new WebSocketSession[6];
                for (int i = 0; i < 6; i++) {
                    sessions[i] = ws();
                    reg.join("general", "w" + i, sessions[i], null, null);
                }
                CountDownLatch go = new CountDownLatch(1);
                List<Future<VoiceRegistry.StreamResult>> futures = new ArrayList<>();
                for (int i = 0; i < 6; i++) {
                    final int n = i;
                    futures.add(pool.submit(() -> {
                        go.await();
                        return reg.watch("w" + n, sessions[n], "streamer");
                    }));
                }
                go.countDown();
                int okCount = 0;
                int full = 0;
                for (var f : futures) {
                    var r = f.get();
                    if (r instanceof VoiceRegistry.StreamResult.Ok) okCount++;
                    if (r instanceof VoiceRegistry.StreamResult.Full) full++;
                }
                assertThat(okCount).as("round %d", round).isEqualTo(3);
                assertThat(full).isEqualTo(3);
                assertThat(member(reg, "general", "streamer").watchers()).isEqualTo(3);
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
