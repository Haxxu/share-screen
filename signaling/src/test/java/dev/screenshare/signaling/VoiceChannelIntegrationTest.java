package dev.screenshare.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Voice V1b–V3 qua WebSocket thật. Mỗi test dùng KÊNH RIÊNG (t1…t9) vì cả class dùng chung một server/sổ.
 * Grace 1 s và tối đa 3 người/kênh để test nhanh.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = {
        "spring.config.import=optional:file:./does-not-exist.properties",
        "signaling.allowed-origins=http://localhost:*",
        "voice.session-secret=integration-test-secret-integration-test",
        "voice.max-members=3",
        "voice.member-grace=1s",
        "voice.max-stream-watchers=1",
        "voice.users.alice=${it.hash}", "voice.users.bob=${it.hash}", "voice.users.carol=${it.hash}",
        "voice.users.dave=${it.hash}",
        "voice.servers[0].id=home", "voice.servers[0].name=home",
        "voice.servers[0].channels[0].id=general", "voice.servers[0].channels[0].name=General",
        "voice.servers[0].channels[1].id=game", "voice.servers[0].channels[1].name=Game",
        "voice.servers[0].channels[2].id=t1", "voice.servers[0].channels[2].name=T1",
        "voice.servers[0].channels[3].id=t2", "voice.servers[0].channels[3].name=T2",
        "voice.servers[0].channels[4].id=t3", "voice.servers[0].channels[4].name=T3",
        "voice.servers[0].channels[5].id=t4", "voice.servers[0].channels[5].name=T4",
        "voice.servers[0].channels[6].id=t5", "voice.servers[0].channels[6].name=T5",
        "voice.servers[0].channels[7].id=t6", "voice.servers[0].channels[7].name=T6",
        "voice.servers[0].channels[8].id=t7", "voice.servers[0].channels[8].name=T7",
        "voice.servers[0].channels[9].id=t8", "voice.servers[0].channels[9].name=T8",
        "voice.servers[0].channels[10].id=t9", "voice.servers[0].channels[10].name=T9",
        "voice.servers[0].channels[11].id=t10", "voice.servers[0].channels[11].name=T10",
        "voice.servers[0].channels[12].id=t11", "voice.servers[0].channels[12].name=T11",
        "voice.servers[0].channels[13].id=t12", "voice.servers[0].channels[13].name=T12",
        "voice.servers[0].channels[14].id=t13", "voice.servers[0].channels[14].name=T13",
        "voice.servers[0].channels[15].id=v1", "voice.servers[0].channels[15].name=V1",
        "voice.servers[0].channels[16].id=v2", "voice.servers[0].channels[16].name=V2",
        "voice.servers[0].channels[17].id=v3", "voice.servers[0].channels[17].name=V3",
        "voice.admins[0]=alice"})
class VoiceChannelIntegrationTest {

    private static final String PASSWORD = "integration-pass-2";
    private static final String ORIGIN = "http://localhost:3000";
    private static final java.nio.file.Path PROFILES;

    static {
        try {
            PROFILES = java.nio.file.Files.createTempDirectory("voice-it-profiles");
        } catch (java.io.IOException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    @DynamicPropertySource
    static void hash(DynamicPropertyRegistry registry) {
        registry.add("it.hash", () -> new BCryptPasswordEncoder().encode(PASSWORD));
        // Không bao giờ ghi vào data/ của repo.
        registry.add("voice.profiles-file", () -> PROFILES.resolve("profiles.json").toString());
    }

    @Value("${local.server.port}")
    int port;

    private final HttpClient http = HttpClient.newHttpClient();
    private final ObjectMapper json = new ObjectMapper();

    /** Một client WebSocket: gom mọi tin nhận được vào hàng đợi theo đúng thứ tự đến. */
    private final class Client {
        final BlockingQueue<JsonNode> inbox = new LinkedBlockingQueue<>();
        final java.util.concurrent.CompletableFuture<Integer> closeCode = new java.util.concurrent.CompletableFuture<>();
        final WebSocket ws;

        Client(String user) throws Exception {
            var builder = http.newWebSocketBuilder().header("Origin", ORIGIN);
            if (user != null) builder.header("Cookie", login(user));
            ws = builder.buildAsync(URI.create("ws://127.0.0.1:" + port + "/ws"), new WebSocket.Listener() {
                private final StringBuilder buf = new StringBuilder();

                @Override
                public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
                    buf.append(data);
                    if (last) {
                        inbox.add(json.readTree(buf.toString()));
                        buf.setLength(0);
                    }
                    w.request(1);
                    return null;
                }

                @Override
                public CompletionStage<?> onClose(WebSocket w, int code, String reason) {
                    closeCode.complete(code);
                    return null;
                }
            }).get(5, TimeUnit.SECONDS);
        }

        void send(String text) {
            ws.sendText(text, true).join();
        }

        void join(String channel) {
            send("{\"type\":\"voice-join\",\"channel\":\"" + channel + "\"}");
        }

        /** Nối lại WebSocket mà peer vẫn chạy (client gửi connected:true). */
        void rejoin(String channel) {
            send("{\"type\":\"voice-join\",\"channel\":\"" + channel + "\",\"connected\":true}");
        }

        /** Tin kế tiếp, đúng thứ tự đến. */
        JsonNode next() throws Exception {
            JsonNode m = inbox.poll(5, TimeUnit.SECONDS);
            assertThat(m).as("expected a message within 5 s").isNotNull();
            return m;
        }

        /** Bỏ qua tin không khớp (vd: voice-servers push) cho tới khi gặp tin khớp. */
        JsonNode await(Predicate<JsonNode> p) throws Exception {
            long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(6);
            while (System.nanoTime() < end) {
                JsonNode m = inbox.poll(200, TimeUnit.MILLISECONDS);
                if (m != null && p.test(m)) return m;
            }
            throw new AssertionError("no matching message");
        }

        JsonNode awaitType(String type) throws Exception {
            return await(m -> type.equals(m.path("type").asString()));
        }

        void close() {
            ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye");
        }
    }

    private String login(String user) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/login"))
                .header("Content-Type", "application/json").header("Origin", ORIGIN)
                .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"" + user + "\",\"password\":\"" + PASSWORD + "\"}"))
                .build();
        var res = http.send(req, HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).isEqualTo(204);
        String setCookie = res.headers().firstValue("Set-Cookie").orElseThrow();
        return setCookie.substring(0, setCookie.indexOf(';'));
    }

    private static String type(JsonNode m) {
        return m.path("type").asString();
    }

    @Test
    void joinOrderAndMemberJoinedArrivesBeforeRelayedOffer() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        try {
            alice.join("t1");
            JsonNode a = alice.next();
            assertThat(type(a)).isEqualTo("voice-joined");
            assertThat(a.get("channel").asString()).isEqualTo("t1");
            assertThat(a.get("members")).isEmpty();
            assertThat(a.has("iceServers")).isTrue();

            bob.join("t1");
            JsonNode b = bob.next();
            assertThat(type(b)).isEqualTo("voice-joined");
            assertThat(b.get("members")).hasSize(1);
            assertThat(b.get("members").get(0).get("username").asString()).isEqualTo("alice");
            assertThat(b.get("members").get(0).get("connected").asBoolean()).isTrue();
            // Bob chỉ offer SAU khi nhận voice-joined (đúng như client thật).
            bob.send("{\"type\":\"offer\",\"to\":\"alice\",\"data\":{\"sdp\":\"v=0 fake\"}}");

            JsonNode joined = alice.next();
            assertThat(type(joined)).isEqualTo("voice-member-joined");
            assertThat(joined.get("username").asString()).isEqualTo("bob");
            assertThat(joined.get("channel").asString()).isEqualTo("t1");
            assertThat(joined.get("connected").asBoolean()).isFalse(); // vào mới: chưa có peer nào
            JsonNode offer = alice.next(); // ngay sau member-joined, không bao giờ trước
            assertThat(type(offer)).isEqualTo("offer");
            assertThat(offer.get("from").asString()).isEqualTo("bob");
            assertThat(offer.get("data").get("sdp").asString()).isEqualTo("v=0 fake");

            // answer ngược lại: alice → bob
            alice.send("{\"type\":\"answer\",\"to\":\"bob\",\"data\":{\"sdp\":\"answer\"}}");
            JsonNode answer = bob.next();
            assertThat(type(answer)).isEqualTo("answer");
            assertThat(answer.get("from").asString()).isEqualTo("alice");

            carol.join("t1");
            JsonNode c = carol.next();
            assertThat(c.get("members")).hasSize(2);
            assertThat(c.get("members").get(0).get("username").asString()).isEqualTo("alice");
            assertThat(c.get("members").get(1).get("username").asString()).isEqualTo("bob");
            assertThat(alice.awaitType("voice-member-joined").get("username").asString()).isEqualTo("carol");
            assertThat(bob.awaitType("voice-member-joined").get("username").asString()).isEqualTo("carol");
        } finally {
            alice.close();
            bob.close();
            carol.close();
        }
    }

    @Test
    void relayToAnotherChannelOrNobodyIsRejected() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        try {
            alice.join("t2");
            alice.next();
            bob.join("t3");
            bob.next();
            alice.send("{\"type\":\"offer\",\"to\":\"bob\",\"data\":{}}");
            assertThat(alice.next().get("code").asString()).isEqualTo("NO_TARGET");
            alice.send("{\"type\":\"offer\",\"to\":\"ghost\",\"data\":{}}");
            assertThat(alice.next().get("code").asString()).isEqualTo("NO_TARGET");
            // carol chưa ở kênh nào
            carol.send("{\"type\":\"offer\",\"to\":\"alice\",\"data\":{}}");
            assertThat(carol.next().get("code").asString()).isEqualTo("NOT_IN_CHANNEL");
            carol.send("{\"type\":\"voice-state\",\"muted\":true,\"deafened\":false}");
            assertThat(carol.next().get("code").asString()).isEqualTo("NOT_IN_CHANNEL");
            carol.send("{\"type\":\"voice-leave\"}");
            assertThat(carol.next().get("code").asString()).isEqualTo("NOT_IN_CHANNEL");
            carol.send("{\"type\":\"voice-join\",\"channel\":\"nope\"}");
            assertThat(carol.next().get("code").asString()).isEqualTo("CHANNEL_NOT_FOUND");
            carol.send("{\"type\":\"voice-join\",\"channel\":\"BAD ID\"}");
            assertThat(carol.next().get("code").asString()).isEqualTo("BAD_MESSAGE");
        } finally {
            alice.close();
            bob.close();
            carol.close();
        }
    }

    @Test
    void voiceStateIsBroadcastAndPushedAndLeaveIsImmediate() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            alice.send("{\"type\":\"voice-servers\"}");
            assertThat(type(alice.next())).isEqualTo("voice-servers");
            alice.join("t4");
            alice.awaitType("voice-joined");
            bob.join("t4");
            bob.awaitType("voice-joined");

            bob.send("{\"type\":\"voice-state\",\"muted\":true,\"deafened\":false}");
            JsonNode st = alice.awaitType("voice-state");
            assertThat(st.get("username").asString()).isEqualTo("bob");
            assertThat(st.get("muted").asBoolean()).isTrue();
            assertThat(st.get("deafened").asBoolean()).isFalse();
            // push voice-servers phản ánh mute của bob
            JsonNode push = alice.await(m -> type(m).equals("voice-servers") && bobMuted(m, "t4"));
            assertThat(push).isNotNull();

            bob.send("{\"type\":\"voice-leave\"}");
            JsonNode left = alice.awaitType("voice-member-left");
            assertThat(left.get("username").asString()).isEqualTo("bob");
            assertThat(left.get("channel").asString()).isEqualTo("t4");
        } finally {
            alice.close();
            bob.close();
        }
    }

    private static boolean bobMuted(JsonNode serversMsg, String channel) {
        for (JsonNode ch : serversMsg.get("servers").get(0).get("channels")) {
            if (!ch.get("id").asString().equals(channel)) continue;
            for (JsonNode m : ch.get("members")) {
                if (m.get("username").asString().equals("bob") && m.get("muted").asBoolean()) return true;
            }
        }
        return false;
    }

    @Test
    void guestVoiceJoinIsAuthRequired() throws Exception {
        Client guest = new Client(null);
        try {
            guest.join("t5");
            assertThat(guest.next().get("code").asString()).isEqualTo("AUTH_REQUIRED");
            guest.send("{\"type\":\"offer\",\"to\":\"alice\",\"data\":{}}");
            assertThat(guest.next().get("code").asString()).isEqualTo("NOT_IN_ROOM"); // đường phòng cũ giữ nguyên
        } finally {
            guest.close();
        }
    }

    @Test
    void channelFullAtMaxMembers() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        Client dave = new Client("dave");
        try {
            for (Client c : new Client[] {alice, bob, carol}) {
                c.join("t6");
                c.awaitType("voice-joined");
            }
            dave.join("t6");
            assertThat(dave.next().get("code").asString()).isEqualTo("CHANNEL_FULL");
        } finally {
            alice.close();
            bob.close();
            carol.close();
            dave.close();
        }
    }

    @Test
    void secondSocketOfSameUserReplacesTheFirstWith4001() throws Exception {
        Client alice = new Client("alice");
        Client bob1 = new Client("bob");
        Client bob2 = new Client("bob");
        try {
            alice.join("t7");
            alice.awaitType("voice-joined");
            bob1.join("t7");
            bob1.awaitType("voice-joined");
            alice.awaitType("voice-member-joined");

            bob2.join("t7");
            assertThat(bob1.closeCode.get(5, TimeUnit.SECONDS)).isEqualTo(4001);
            JsonNode joined = bob2.awaitType("voice-joined");
            assertThat(joined.get("members")).hasSize(1);
            // Tab mới (connected:false): alice bỏ peer cũ, chờ offer mới; KHÔNG nhận voice-member-left.
            JsonNode again = alice.awaitType("voice-member-joined");
            assertThat(again.get("username").asString()).isEqualTo("bob");
            assertThat(again.get("connected").asBoolean()).isFalse();
            Thread.sleep(1500); // dài hơn grace: nếu close của bob1 xoá nhầm thì alice sẽ nhận member-left
            assertThat(alice.inbox.stream().map(VoiceChannelIntegrationTest::type)).doesNotContain("voice-member-left");
        } finally {
            alice.close();
            bob1.close();
            bob2.close();
        }
    }

    @Test
    void socketCloseGivesGraceThenMemberLeft() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            alice.send("{\"type\":\"voice-servers\"}");
            alice.awaitType("voice-servers");
            alice.join("t8");
            alice.awaitType("voice-joined");
            bob.join("t8");
            bob.awaitType("voice-joined");

            long t0 = System.nanoTime();
            bob.close();
            JsonNode push = alice.await(m -> type(m).equals("voice-servers") && bobDisconnected(m));
            assertThat(push).isNotNull();
            JsonNode left = alice.awaitType("voice-member-left");
            assertThat(left.get("username").asString()).isEqualTo("bob");
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0)).isGreaterThanOrEqualTo(900);
            // và push cuối không còn bob
            JsonNode last = alice.await(m -> type(m).equals("voice-servers") && !bobPresent(m));
            assertThat(last).isNotNull();
        } finally {
            alice.close();
            bob.close();
        }
    }

    @Test
    void rejoinWithinGraceReattachesWithoutMemberLeft() throws Exception {
        Client alice = new Client("alice");
        Client bob1 = new Client("carol");
        try {
            alice.join("general");
            alice.awaitType("voice-joined");
            bob1.join("general");
            bob1.awaitType("voice-joined");
            alice.awaitType("voice-member-joined");

            bob1.close();
            Thread.sleep(300);
            Client bob2 = new Client("carol");
            try {
                bob2.rejoin("general"); // chỉ WebSocket rớt, peer vẫn chạy
                JsonNode joined = bob2.awaitType("voice-joined");
                assertThat(joined.get("members")).hasSize(1);
                JsonNode again = alice.awaitType("voice-member-joined");
                assertThat(again.get("username").asString()).isEqualTo("carol");
                assertThat(again.get("connected").asBoolean()).isTrue();
                Thread.sleep(1500); // qua hết grace cũ
                assertThat(alice.inbox.stream().map(VoiceChannelIntegrationTest::type)).doesNotContain("voice-member-left");
            } finally {
                bob2.close();
            }
        } finally {
            alice.close();
            bob1.close();
        }
    }

    private static boolean bobDisconnected(JsonNode serversMsg) {
        for (JsonNode ch : serversMsg.get("servers").get(0).get("channels")) {
            for (JsonNode m : ch.get("members")) {
                if (m.get("username").asString().equals("bob") && !m.get("connected").asBoolean()) return true;
            }
        }
        return false;
    }

    private static boolean bobPresent(JsonNode serversMsg) {
        for (JsonNode ch : serversMsg.get("servers").get(0).get("channels")) {
            for (JsonNode m : ch.get("members")) {
                if (m.get("username").asString().equals("bob")) return true;
            }
        }
        return false;
    }

    // ------------------------------------------------------------------------------------------- stream (V4)

    private static JsonNode liveEntry(JsonNode serversMsg, String channel, String user) {
        for (JsonNode ch : serversMsg.get("servers").get(0).get("channels")) {
            if (!ch.get("id").asString().equals(channel)) continue;
            for (JsonNode m : ch.get("members")) if (m.get("username").asString().equals(user)) return m;
        }
        return null;
    }

    @Test
    void goLiveWatchRelayErrorsAndStop() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        try {
            alice.send("{\"type\":\"voice-servers\"}");
            alice.awaitType("voice-servers");
            alice.join("t9");
            alice.awaitType("voice-joined");
            bob.join("t9");
            bob.awaitType("voice-joined");
            carol.join("t9");
            carol.awaitType("voice-joined");

            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            assertThat(bob.awaitType("error").get("code").asString()).isEqualTo("NOT_LIVE");

            alice.send("{\"type\":\"voice-stream-start\"}");
            JsonNode live = alice.await(m -> type(m).equals("voice-servers")
                    && liveEntry(m, "t9", "alice") != null && liveEntry(m, "t9", "alice").get("live").asBoolean());
            assertThat(liveEntry(live, "t9", "alice").get("watchers").asInt()).isZero();

            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            JsonNode wj = alice.awaitType("voice-stream-watcher-joined");
            assertThat(wj.get("username").asString()).isEqualTo("bob");
            alice.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t9", "alice") != null
                    && liveEntry(m, "t9", "alice").get("watchers").asInt() == 1);

            // streamer OFFER cho watcher trên peer connection riêng; data chuyển nguyên văn
            alice.send("{\"type\":\"offer\",\"to\":\"bob\",\"data\":{\"pc\":\"stream:alice\",\"sdp\":\"v=0 screen\"}}");
            JsonNode offer = bob.awaitType("offer");
            assertThat(offer.get("from").asString()).isEqualTo("alice");
            assertThat(offer.get("data").get("pc").asString()).isEqualTo("stream:alice");
            assertThat(offer.get("data").get("sdp").asString()).isEqualTo("v=0 screen");

            // cap = 1 (voice.max-stream-watchers) → người thứ hai bị từ chối
            carol.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            assertThat(carol.awaitType("error").get("code").asString()).isEqualTo("STREAM_FULL");
            // tự xem mình / thiếu streamer
            alice.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            assertThat(alice.awaitType("error").get("code").asString()).isEqualTo("BAD_MESSAGE");
            carol.send("{\"type\":\"voice-stream-watch\"}");
            assertThat(carol.awaitType("error").get("code").asString()).isEqualTo("BAD_MESSAGE");

            alice.send("{\"type\":\"voice-stream-stop\"}");
            JsonNode ended = bob.awaitType("voice-stream-ended");
            assertThat(ended.get("streamer").asString()).isEqualTo("alice");
            alice.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t9", "alice") != null
                    && !liveEntry(m, "t9", "alice").get("live").asBoolean()
                    && liveEntry(m, "t9", "alice").get("watchers").asInt() == 0);
        } finally {
            alice.close();
            bob.close();
            carol.close();
        }
    }

    @Test
    void streamControlOutsideChannelIsRejected() throws Exception {
        Client alice = new Client("alice");
        try {
            alice.send("{\"type\":\"voice-stream-start\"}");
            assertThat(alice.awaitType("error").get("code").asString()).isEqualTo("NOT_IN_CHANNEL");
            alice.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"bob\"}");
            assertThat(alice.awaitType("error").get("code").asString()).isEqualTo("NOT_IN_CHANNEL");
        } finally {
            alice.close();
        }
    }

    @Test
    void watcherLeftOnUnwatchAndStreamEndsWhenStreamerSocketClosesAfterGrace() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            alice.join("t10");
            alice.awaitType("voice-joined");
            bob.join("t10");
            bob.send("{\"type\":\"voice-servers\"}");
            bob.awaitType("voice-joined");
            alice.send("{\"type\":\"voice-stream-start\"}");
            bob.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t10", "alice") != null
                    && liveEntry(m, "t10", "alice").get("live").asBoolean()); // đã live rồi mới watch
            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            alice.awaitType("voice-stream-watcher-joined");

            bob.send("{\"type\":\"voice-stream-unwatch\",\"streamer\":\"alice\"}");
            assertThat(alice.awaitType("voice-stream-watcher-left").get("username").asString()).isEqualTo("bob");

            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            alice.awaitType("voice-stream-watcher-joined");

            long t0 = System.nanoTime();
            alice.close();
            JsonNode ended = bob.awaitType("voice-stream-ended");
            assertThat(ended.get("streamer").asString()).isEqualTo("alice");
            // trong grace (1 s) stream KHÔNG bị kết thúc; chỉ kết thúc khi thật sự bị xoá khỏi kênh
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0)).isGreaterThanOrEqualTo(900);
        } finally {
            alice.close();
            bob.close();
        }
    }

    @Test
    void watcherLeavingChannelNotifiesStreamer() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            alice.join("t11");
            alice.awaitType("voice-joined");
            bob.join("t11");
            bob.send("{\"type\":\"voice-servers\"}");
            bob.awaitType("voice-joined");
            alice.send("{\"type\":\"voice-stream-start\"}");
            bob.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t11", "alice") != null
                    && liveEntry(m, "t11", "alice").get("live").asBoolean()); // đã live rồi mới watch
            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            alice.awaitType("voice-stream-watcher-joined");
            bob.send("{\"type\":\"voice-leave\"}");
            assertThat(alice.awaitType("voice-stream-watcher-left").get("username").asString()).isEqualTo("bob");
        } finally {
            alice.close();
            bob.close();
        }
    }

    // ------------------------------------------------------------------------------------------- V5

    private java.net.http.HttpResponse<String> put(String path, String body, String cookie, String origin)
            throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .header("Content-Type", "application/json").PUT(HttpRequest.BodyPublishers.ofString(body));
        if (origin != null) b.header("Origin", origin);
        if (cookie != null) b.header("Cookie", cookie);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode me(String cookie) throws Exception {
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/me")).header("Cookie", cookie)
                .GET().build();
        return json.readTree(http.send(req, HttpResponse.BodyHandlers.ofString()).body());
    }

    @Test
    void displayNameIsSavedShownInMeAndPushedToSubscribers() throws Exception {
        String cookie = login("dave");
        assertThat(me(cookie).get("displayName").isNull()).isTrue();
        assertThat(me(cookie).get("admin").asBoolean()).isFalse();
        assertThat(me(login("alice")).get("admin").asBoolean()).isTrue();

        Client bob = new Client("bob");
        try {
            bob.send("{\"type\":\"voice-servers\"}");
            bob.awaitType("voice-servers");
            Client dave = new Client("dave");
            try {
                dave.join("t12");
                dave.awaitType("voice-joined");
                assertThat(put("/api/me/display-name", "{\"displayName\":\"  Dave ✨  \"}", cookie, ORIGIN)
                        .statusCode()).isEqualTo(204);
                assertThat(me(cookie).get("displayName").asString()).isEqualTo("Dave ✨");
                JsonNode push = bob.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t12", "dave") != null
                        && !liveEntry(m, "t12", "dave").get("displayName").isNull());
                assertThat(liveEntry(push, "t12", "dave").get("displayName").asString()).isEqualTo("Dave ✨");
                // người vào sau thấy tên trong voice-joined.members[]
                Client carol = new Client("carol");
                try {
                    carol.join("t12");
                    JsonNode joined = carol.awaitType("voice-joined");
                    assertThat(joined.get("members").get(0).get("displayName").asString()).isEqualTo("Dave ✨");
                } finally {
                    carol.close();
                }
            } finally {
                dave.close();
            }
        } finally {
            bob.close();
        }
    }

    @Test
    void invalidDisplayNameForeignOriginAndNoCookieAreRejected() throws Exception {
        String cookie = login("carol");
        // Trống = xoá tên (ô nhập trống trên UI), không phải lỗi.
        for (String clear : new String[] {"{\"displayName\":\"\"}", "{\"displayName\":\"   \"}", "{\"displayName\":null}"}) {
            assertThat(put("/api/me/display-name", clear, cookie, ORIGIN).statusCode()).as(clear).isEqualTo(204);
        }
        for (String bad : new String[] {
                "{\"displayName\":\"" + "x".repeat(33) + "\"}", "{\"displayName\":\"a\\u0000b\"}",
                "{\"displayName\":\"a\\nb\"}", "{\"displayName\":\"a\\u202Eb\"}"}) {
            var res = put("/api/me/display-name", bad, cookie, ORIGIN);
            assertThat(res.statusCode()).as(bad).isEqualTo(400);
            assertThat(res.body()).contains("BAD_NAME");
        }
        assertThat(put("/api/me/display-name", "{\"displayName\":\"ok\"}", cookie, "https://evil.example.com")
                .statusCode()).isEqualTo(403);
        assertThat(put("/api/me/display-name", "{\"displayName\":\"ok\"}", cookie, null).statusCode()).isEqualTo(403);
        assertThat(put("/api/me/display-name", "{\"displayName\":\"ok\"}", null, ORIGIN).statusCode()).isEqualTo(401);
        assertThat(put("/api/me/display-name", "{\"displayName\":\"x\"}", "session=garbage.garbage", ORIGIN)
                .statusCode()).isEqualTo(401);
    }

    @Test
    void adminKickRemovesTargetWhoCanRejoin() throws Exception {
        Client alice = new Client("alice"); // admin
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        try {
            alice.join("t13");
            alice.awaitType("voice-joined");
            bob.join("t13");
            bob.awaitType("voice-joined");
            carol.join("t13");
            carol.awaitType("voice-joined");
            bob.send("{\"type\":\"voice-servers\"}"); // đăng ký nhận push để biết khi nào alice live
            alice.send("{\"type\":\"voice-stream-start\"}");
            bob.await(m -> type(m).equals("voice-servers") && liveEntry(m, "t13", "alice") != null
                    && liveEntry(m, "t13", "alice").get("live").asBoolean()); // đã live rồi mới watch
            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            alice.awaitType("voice-stream-watcher-joined");

            alice.send("{\"type\":\"voice-kick\",\"username\":\"bob\"}");
            JsonNode kicked = bob.awaitType("voice-kicked");
            assertThat(kicked.get("by").asString()).isEqualTo("alice");
            assertThat(carol.awaitType("voice-member-left").get("username").asString()).isEqualTo("bob");
            // dọn stream như voice-leave: streamer biết watcher đã đi
            assertThat(alice.awaitType("voice-stream-watcher-left").get("username").asString()).isEqualTo("bob");
            assertThat(bob.closeCode.isDone()).isFalse(); // WebSocket không bị đóng

            // không còn trong kênh → kick lần nữa là NO_TARGET; kick chính mình là BAD_MESSAGE
            alice.send("{\"type\":\"voice-kick\",\"username\":\"bob\"}");
            assertThat(alice.awaitType("error").get("code").asString()).isEqualTo("NO_TARGET");
            alice.send("{\"type\":\"voice-kick\",\"username\":\"alice\"}");
            assertThat(alice.awaitType("error").get("code").asString()).isEqualTo("BAD_MESSAGE");

            // kick không phải ban: vào lại được
            bob.join("t13");
            assertThat(bob.awaitType("voice-joined").get("members")).hasSize(2);
        } finally {
            alice.close();
            bob.close();
            carol.close();
        }
    }

    // ------------------------------------------------------------------------------- view (AD10)

    /** alice phát trong kênh, bob vào cùng kênh; cả hai đã nhận voice-joined. */
    private void liveStream(Client alice, Client bob, String channel) throws Exception {
        alice.join(channel);
        alice.awaitType("voice-joined");
        bob.join(channel);
        bob.awaitType("voice-joined");
        alice.send("{\"type\":\"voice-stream-start\"}");
        bob.send("{\"type\":\"voice-servers\"}");
        // Đợi server xử lý xong stream-start (push voice-servers có live=true).
        bob.await(m -> "voice-servers".equals(type(m)) && m.toString().contains("\"live\":true"));
    }

    /** Ping sau các tin trước: nhận được error UNKNOWN_TYPE nghĩa là server đã xử lý xong mọi tin trước đó. */
    private static void barrier(Client c) throws Exception {
        c.send("{\"type\":\"voice-barrier\"}");
        assertThat(c.awaitType("error").get("code").asString()).isEqualTo("UNKNOWN_TYPE");
    }

    @Test
    void watchCarriesViewAndViewChangesReachTheStreamerWithOnlyKnownFields() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            liveStream(alice, bob, "v1");
            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\",\"view\":"
                    + "{\"maxShortSide\":1080,\"maxFps\":30,\"paused\":false,\"mobile\":true,\"evil\":\"x\"}}");
            JsonNode joined = alice.awaitType("voice-stream-watcher-joined");
            assertThat(joined.get("username").asString()).isEqualTo("bob");
            assertThat(joined.get("view")).isEqualTo(json.readTree(
                    "{\"maxShortSide\":1080,\"maxFps\":30,\"paused\":false,\"mobile\":true}"));

            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\",\"view\":{\"paused\":true}}");
            JsonNode change = alice.awaitType("voice-stream-watcher-view");
            assertThat(change.get("username").asString()).isEqualTo("bob");
            assertThat(change.get("view")).isEqualTo(json.readTree(
                    "{\"maxShortSide\":0,\"maxFps\":0,\"paused\":true,\"mobile\":false}"));

            // Số khổng lồ / âm / lẻ: kẹp, không tràn, không lỗi.
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\",\"view\":"
                    + "{\"maxShortSide\":1e40,\"maxFps\":99999999999,\"paused\":null}}");
            JsonNode huge = alice.awaitType("voice-stream-watcher-view").get("view");
            assertThat(huge.get("maxShortSide").asInt()).isEqualTo(4320);
            assertThat(huge.get("maxFps").asInt()).isEqualTo(120);
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\",\"view\":{\"maxShortSide\":2,\"maxFps\":1.9}}");
            JsonNode tiny = alice.awaitType("voice-stream-watcher-view").get("view");
            assertThat(tiny.get("maxShortSide").asInt()).isEqualTo(144);
            assertThat(tiny.get("maxFps").asInt()).isEqualTo(5);
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\",\"view\":{\"maxShortSide\":-5,\"maxFps\":0}}");
            JsonNode neg = alice.awaitType("voice-stream-watcher-view").get("view");
            assertThat(neg.get("maxShortSide").asInt()).isZero();
            assertThat(neg.get("maxFps").asInt()).isZero();
        } finally {
            alice.close();
            bob.close();
        }
    }

    @Test
    void viewFromSomeoneNotWatchingIsIgnoredAndOldClientsStillWatch() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            liveStream(alice, bob, "v2");
            String view = "\"view\":{\"maxShortSide\":720}";
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\"," + view + "}"); // chưa xem
            barrier(bob);
            // Client cũ: không có view → watcher-joined cũng không có field view.
            bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"}");
            JsonNode first = alice.await(m -> type(m).startsWith("voice-stream-"));
            assertThat(type(first)).isEqualTo("voice-stream-watcher-joined"); // không có watcher-view nào trước đó
            assertThat(first.has("view")).isFalse();

            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"carol\"," + view + "}"); // sai người phát
            bob.send("{\"type\":\"voice-stream-unwatch\",\"streamer\":\"alice\"}");
            alice.awaitType("voice-stream-watcher-left");
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\"," + view + "}"); // đã thôi xem
            barrier(bob);
            barrier(alice);
            assertThat(alice.inbox).noneMatch(m -> "voice-stream-watcher-view".equals(type(m)));
        } finally {
            alice.close();
            bob.close();
        }
    }

    @Test
    void garbageViewIsRejectedAndNothingReachesTheStreamer() throws Exception {
        Client alice = new Client("alice");
        Client bob = new Client("bob");
        try {
            liveStream(alice, bob, "v3");
            for (String bad : new String[] {
                    "\"view\":\"hello\"", "\"view\":[1,2]", "\"view\":{\"maxShortSide\":\"720\"}",
                    "\"view\":{\"maxFps\":{}}", "\"view\":{\"paused\":\"yes\"}", "\"view\":{\"mobile\":1}"}) {
                bob.send("{\"type\":\"voice-stream-watch\",\"streamer\":\"alice\"," + bad + "}");
                assertThat(bob.awaitType("error").get("code").asString()).as(bad).isEqualTo("BAD_MESSAGE");
                bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\"," + bad + "}");
                assertThat(bob.awaitType("error").get("code").asString()).as(bad).isEqualTo("BAD_MESSAGE");
            }
            bob.send("{\"type\":\"voice-stream-view\",\"streamer\":\"alice\"}");
            assertThat(bob.awaitType("error").get("code").asString()).isEqualTo("BAD_MESSAGE");
            barrier(alice);
            assertThat(alice.inbox).noneMatch(m -> type(m).startsWith("voice-stream-watcher"));
        } finally {
            alice.close();
            bob.close();
        }
    }

    @Test
    void nonAdminKickIsForbiddenAndTargetStays() throws Exception {
        Client bob = new Client("bob");
        Client carol = new Client("carol");
        try {
            bob.join("t12");
            bob.awaitType("voice-joined");
            carol.join("t12");
            carol.awaitType("voice-joined");
            bob.send("{\"type\":\"voice-kick\",\"username\":\"carol\"}");
            assertThat(bob.awaitType("error").get("code").asString()).isEqualTo("FORBIDDEN");
            carol.send("{\"type\":\"voice-state\",\"muted\":true,\"deafened\":false}"); // vẫn là thành viên
            assertThat(bob.awaitType("voice-state").get("username").asString()).isEqualTo("carol");
        } finally {
            bob.close();
            carol.close();
        }
    }
}
