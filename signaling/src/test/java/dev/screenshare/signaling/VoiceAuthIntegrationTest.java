package dev.screenshare.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Chạy cả server thật: đăng nhập qua HTTP → cookie → mở WebSocket /ws với cookie đó. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = {
        // Không đọc secrets.properties thật của máy này: test phải giống nhau ở mọi máy.
        "spring.config.import=optional:file:./does-not-exist.properties",
        "signaling.allowed-origins=http://localhost:*",
        "voice.session-secret=integration-test-secret-integration-test",
        "voice.users.alice=${it.alice.hash}"})
class VoiceAuthIntegrationTest {

    private static final String PASSWORD = "integration-pass-1";
    private static final String ORIGIN = "http://localhost:3000";

    @DynamicPropertySource
    static void hash(DynamicPropertyRegistry registry) {
        registry.add("it.alice.hash", () -> new BCryptPasswordEncoder().encode(PASSWORD));
    }

    @Value("${local.server.port}")
    int port;

    private final HttpClient http = HttpClient.newHttpClient();
    private final ObjectMapper json = new ObjectMapper();

    private HttpResponse<String> post(String path, String body, String origin) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (origin != null) b.header("Origin", origin);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(String path, String cookie) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).GET();
        if (cookie != null) b.header("Cookie", cookie);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private String loginCookie() throws Exception {
        var res = post("/api/login", "{\"username\":\"alice\",\"password\":\"" + PASSWORD + "\"}", ORIGIN);
        assertThat(res.statusCode()).isEqualTo(204);
        String setCookie = res.headers().firstValue("Set-Cookie").orElseThrow();
        return setCookie.substring(0, setCookie.indexOf(';'));
    }

    /** Mở /ws, gửi voice-servers, trả JSON của tin đầu tiên nhận được. */
    private JsonNode askVoiceServers(String cookie) throws Exception {
        CompletableFuture<String> first = new CompletableFuture<>();
        var builder = http.newWebSocketBuilder().header("Origin", ORIGIN);
        if (cookie != null) builder.header("Cookie", cookie);
        WebSocket ws = builder.buildAsync(URI.create("ws://127.0.0.1:" + port + "/ws"), new WebSocket.Listener() {
            private final StringBuilder buf = new StringBuilder();

            @Override
            public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
                buf.append(data);
                if (last) first.complete(buf.toString());
                w.request(1);
                return null;
            }
        }).get(5, TimeUnit.SECONDS);
        try {
            ws.sendText("{\"type\":\"voice-servers\"}", true);
            return json.readTree(first.get(5, TimeUnit.SECONDS));
        } finally {
            ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye");
        }
    }

    @Test
    void loginSetsHardenedCookieAndMeWorks() throws Exception {
        var res = post("/api/login", "{\"username\":\"alice\",\"password\":\"" + PASSWORD + "\"}", ORIGIN);
        assertThat(res.statusCode()).isEqualTo(204);
        assertThat(res.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
        String setCookie = res.headers().firstValue("Set-Cookie").orElseThrow();
        assertThat(setCookie).startsWith("session=").contains("HttpOnly", "Secure", "SameSite=Strict", "Path=/",
                "Max-Age=" + 30 * 24 * 3600);

        var me = get("/api/me", setCookie.substring(0, setCookie.indexOf(';')));
        assertThat(me.statusCode()).isEqualTo(200);
        assertThat(json.readTree(me.body()).get("username").asString()).isEqualTo("alice");
        assertThat(me.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
    }

    @Test
    void meWithoutOrWithBadCookieIs401() throws Exception {
        assertThat(get("/api/me", null).statusCode()).isEqualTo(401);
        assertThat(get("/api/me", "session=garbage.garbage").statusCode()).isEqualTo(401);
    }

    @Test
    void wrongPasswordAndUnknownUserGiveTheSame401() throws Exception {
        var wrong = post("/api/login", "{\"username\":\"alice\",\"password\":\"nope\"}", ORIGIN);
        var unknown = post("/api/login", "{\"username\":\"nobody\",\"password\":\"nope\"}", ORIGIN);
        assertThat(wrong.statusCode()).isEqualTo(401);
        assertThat(unknown.statusCode()).isEqualTo(401);
        assertThat(wrong.body()).isEqualTo(unknown.body()).contains("BAD_CREDENTIALS");
        assertThat(wrong.headers().firstValue("Set-Cookie")).isEmpty();
    }

    @Test
    void foreignOriginOrNoOriginIsForbidden() throws Exception {
        String body = "{\"username\":\"alice\",\"password\":\"" + PASSWORD + "\"}";
        assertThat(post("/api/login", body, "https://evil.example.com").statusCode()).isEqualTo(403);
        assertThat(post("/api/login", body, null).statusCode()).isEqualTo(403);
        assertThat(post("/api/logout", "", "https://evil.example.com").statusCode()).isEqualTo(403);
    }

    @Test
    void logoutExpiresTheCookie() throws Exception {
        var res = post("/api/logout", "", ORIGIN);
        assertThat(res.statusCode()).isEqualTo(204);
        assertThat(res.headers().firstValue("Set-Cookie").orElseThrow()).startsWith("session=").contains("Max-Age=0");
    }

    @Test
    void websocketWithCookieGetsVoiceServers() throws Exception {
        JsonNode reply = askVoiceServers(loginCookie());
        assertThat(reply.get("type").asString()).isEqualTo("voice-servers");
        JsonNode home = reply.get("servers").get(0);
        assertThat(home.get("id").asString()).isEqualTo("home");
        assertThat(home.get("name").asString()).isEqualTo("Nhà");
        JsonNode channels = home.get("channels");
        assertThat(channels).hasSize(2);
        assertThat(channels.get(0).get("id").asString()).isEqualTo("general");
        assertThat(channels.get(0).get("name").asString()).isEqualTo("General");
        assertThat(channels.get(1).get("id").asString()).isEqualTo("game");
        assertThat(channels.get(0).get("members")).isEmpty();
    }

    @Test
    void websocketWithoutCookieOrWithForgedCookieIsAuthRequired() throws Exception {
        for (String cookie : List.of("", "session=garbage.garbage")) {
            JsonNode reply = askVoiceServers(cookie.isEmpty() ? null : cookie);
            assertThat(reply.get("type").asString()).isEqualTo("error");
            assertThat(reply.get("code").asString()).isEqualTo("AUTH_REQUIRED");
        }
    }

    @Test
    void eleventhWrongPasswordFromOneClientIsLocked() throws Exception {
        // Dùng IP giả qua CF-Connecting-IP để không khoá các test khác (cùng 127.0.0.1).
        int last = 0;
        for (int i = 0; i < 10; i++) {
            var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/login"))
                    .header("Content-Type", "application/json").header("Origin", ORIGIN)
                    .header("CF-Connecting-IP", "203.0.113.77")
                    .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"alice\",\"password\":\"x\"}")).build();
            last = http.send(req, HttpResponse.BodyHandlers.ofString()).statusCode();
        }
        assertThat(last).isEqualTo(429); // lần sai thứ 10 là lần khoá
        var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/login"))
                .header("Content-Type", "application/json").header("Origin", ORIGIN)
                .header("CF-Connecting-IP", "203.0.113.77")
                .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"alice\",\"password\":\"" + PASSWORD + "\"}")).build();
        var res = http.send(req, HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).isEqualTo(429); // đúng mật khẩu cũng bị khoá
        assertThat(res.body()).contains("LOCKED");
    }
}
