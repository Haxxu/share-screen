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
                List.of(servers));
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
}
