package dev.screenshare.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.TreeMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Trang tải app: chạy server thật, chỉ người đăng nhập mới tải được; APK là file giả trong thư mục tạm. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = {
        // Không đọc secrets.properties thật của máy này.
        "spring.config.import=optional:file:./does-not-exist.properties",
        "voice.session-secret=integration-test-secret-integration-test",
        "voice.users.alice=${it.alice.hash}"})
class AndroidAppIntegrationTest {

    private static final byte[] CONTENT = "PK-fake-apk-0123456789".getBytes(StandardCharsets.US_ASCII);
    private static final String DOWNLOAD = "/download/screen-share-android.apk";
    private static final String SECRET = "integration-test-secret-integration-test";
    private static final String PASSWORD = "integration-pass-1";
    private static final long FUTURE = 4_102_444_800L; // năm 2100

    @TempDir
    static Path dir;

    @DynamicPropertySource
    static void apkPath(DynamicPropertyRegistry registry) {
        registry.add("signaling.android-apk", () -> dir.resolve("app.apk").toString());
        registry.add("it.alice.hash", () -> new BCryptPasswordEncoder().encode(PASSWORD));
    }

    @Value("${local.server.port}")
    int port;

    private final HttpClient http = HttpClient.newHttpClient();
    private final ObjectMapper json = new ObjectMapper();

    private String cookie;

    @BeforeEach
    void writeApkAndLogIn() throws Exception {
        write(CONTENT, Instant.parse("2026-01-02T03:04:05Z"));
        var login = http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/login"))
                .header("Content-Type", "application/json")
                .header("Origin", "http://localhost:3000")
                .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"alice\",\"password\":\"" + PASSWORD + "\"}"))
                .build(), HttpResponse.BodyHandlers.discarding());
        assertThat(login.statusCode()).isEqualTo(204);
        String setCookie = header(login, "Set-Cookie");
        cookie = setCookie.substring(0, setCookie.indexOf(';'));
    }

    private static void write(byte[] content, Instant modified) throws IOException {
        Path apk = dir.resolve("app.apk");
        Files.write(apk, content);
        Files.setLastModifiedTime(apk, FileTime.from(modified));
    }

    /** Request của người đã đăng nhập. */
    private HttpResponse<byte[]> get(String path, String... headers) throws Exception {
        String[] all = Arrays.copyOf(headers, headers.length + 2);
        all[headers.length] = "Cookie";
        all[headers.length + 1] = cookie;
        return send("GET", path, all);
    }

    private HttpResponse<byte[]> send(String method, String path, String... headers) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .method(method, HttpRequest.BodyPublishers.noBody());
        if (headers.length > 0) b.headers(headers);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    /** Ký token đúng cách (cùng secret với server) để thử riêng từng lý do bị từ chối. */
    private static String token(String username, long expires, String secret) throws Exception {
        var enc = Base64.getUrlEncoder().withoutPadding();
        String payload = enc.encodeToString((username + "|" + expires).getBytes(StandardCharsets.UTF_8));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return "session=" + payload + "." + enc.encodeToString(mac.doFinal(payload.getBytes(StandardCharsets.US_ASCII)));
    }

    /** Mọi thứ người gọi nhìn thấy (trừ header Date). */
    private static String visible(HttpResponse<byte[]> res) {
        var headers = new TreeMap<>(res.headers().map());
        headers.remove("date");
        return res.statusCode() + " " + headers + " " + new String(res.body(), StandardCharsets.UTF_8);
    }

    private List<HttpResponse<byte[]>> anonymousRequests() throws Exception {
        return List.of(
                send("GET", DOWNLOAD),
                send("HEAD", DOWNLOAD),
                send("GET", DOWNLOAD, "Range", "bytes=0-"),
                send("GET", DOWNLOAD, "Range", "bytes=5-9", "If-Range", "\"x\""),
                send("GET", "/api/android-app"),
                send("HEAD", "/api/android-app"));
    }

    @Test
    void anonymousGets401AndCannotTellWhetherTheFileExists() throws Exception {
        var present = anonymousRequests();
        Files.delete(dir.resolve("app.apk"));
        var absent = anonymousRequests();
        for (int i = 0; i < present.size(); i++) {
            var res = present.get(i);
            assertThat(res.statusCode()).isEqualTo(401);
            assertThat(header(res, "Cache-Control")).isEqualTo("no-store, private");
            assertThat(header(res, "Content-Disposition")).isNull();
            assertThat(visible(res)).isEqualTo(visible(absent.get(i)));
        }
    }

    @Test
    void forgedExpiredAndRemovedAccountSessionsAreRefused() throws Exception {
        // Token tự ký đúng cách thì được: chứng tỏ các trường hợp dưới bị từ chối đúng vì lý do đang thử.
        assertThat(send("GET", DOWNLOAD, "Cookie", token("alice", FUTURE, SECRET)).statusCode()).isEqualTo(200);
        String good = token("alice", FUTURE, SECRET);
        String otherPayload = token("alice", FUTURE + 1, SECRET);
        var bad = List.of(
                otherPayload.substring(0, otherPayload.indexOf('.')) + good.substring(good.indexOf('.')), // sửa payload
                token("alice", FUTURE, "another-secret-another-secret-another"),                           // chữ ký sai
                token("alice", 1_000_000_000L, SECRET),                                                   // hết hạn
                token("ghost", FUTURE, SECRET),                                                           // tài khoản đã xoá
                "session=garbage", "session=");
        for (String c : bad) {
            assertThat(send("GET", DOWNLOAD, "Cookie", c).statusCode()).as(c).isEqualTo(401);
            assertThat(send("HEAD", DOWNLOAD, "Cookie", c).statusCode()).as(c).isEqualTo(401);
            assertThat(send("GET", "/api/android-app", "Cookie", c).statusCode()).as(c).isEqualTo(401);
            assertThat(send("GET", "/api/me", "Cookie", c).statusCode()).as(c).isEqualTo(401);
        }
    }

    @Test
    void noOtherPathLeadsToTheFile() throws Exception {
        var paths = List.of(DOWNLOAD + "/", DOWNLOAD + ";x=1", "/download/%73creen-share-android.apk",
                "/download;x/screen-share-android.apk", "//download//screen-share-android.apk",
                "/download/./screen-share-android.apk", "/DOWNLOAD/screen-share-android.apk",
                "/screen-share-android.apk", "/app.apk", "/static/app.apk", "/android/dist/screen-share-android.apk",
                "/api/android-app/");
        for (String path : paths) {
            for (var res : List.of(send("GET", path), send("GET", path, "Range", "bytes=0-"))) {
                assertThat(new String(res.body(), StandardCharsets.ISO_8859_1)).as(path).doesNotContain("PK-fake");
                assertThat(res.statusCode()).as(path).isNotIn(200, 206);
            }
        }
    }
    private static String header(HttpResponse<?> res, String name) {
        return res.headers().firstValue(name).orElse(null);
    }

    private static String sha256(byte[] content) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
    }

    @Test
    void infoDescribesTheFileWithoutItsPath() throws Exception {
        var res = get("/api/android-app");
        assertThat(res.statusCode()).isEqualTo(200);
        JsonNode body = json.readTree(res.body());
        assertThat(body.get("available").asBoolean()).isTrue();
        assertThat(body.get("sizeBytes").asLong()).isEqualTo(CONTENT.length);
        assertThat(body.get("sha256").asString()).isEqualTo(sha256(CONTENT));
        assertThat(body.get("updatedAt").asString()).isEqualTo("2026-01-02T03:04:05Z");
        assertThat(new String(res.body(), StandardCharsets.UTF_8)).doesNotContain("app.apk");
    }

    @Test
    void downloadHasTheApkHeaders() throws Exception {
        var res = get(DOWNLOAD);
        assertThat(res.statusCode()).isEqualTo(200);
        assertThat(res.body()).isEqualTo(CONTENT);
        assertThat(header(res, "Content-Type")).isEqualTo("application/vnd.android.package-archive");
        assertThat(header(res, "Content-Length")).isEqualTo(String.valueOf(CONTENT.length));
        assertThat(header(res, "Content-Disposition"))
                .isEqualTo("attachment; filename=\"screen-share-android.apk\"");
        assertThat(header(res, "X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(header(res, "Cache-Control")).isEqualTo("no-store, private");
        assertThat(header(res, "ETag")).isNull();
        assertThat(header(res, "Last-Modified")).isNull();
        assertThat(header(res, "Accept-Ranges")).isEqualTo("bytes");
    }

    @Test
    void rangeReturnsThePart() throws Exception {
        var res = get(DOWNLOAD, "Range", "bytes=5-");
        assertThat(res.statusCode()).isEqualTo(206);
        assertThat(res.body()).isEqualTo(Arrays.copyOfRange(CONTENT, 5, CONTENT.length));
        assertThat(header(res, "Content-Range"))
                .isEqualTo("bytes 5-" + (CONTENT.length - 1) + "/" + CONTENT.length);
    }

    @Test
    void ifRangeCannotBeVerifiedSoTheWholeFileIsSent() throws Exception {
        var res = get(DOWNLOAD, "Range", "bytes=5-", "If-Range", "\"old-version\"");
        assertThat(res.statusCode()).isEqualTo(200);
        assertThat(res.body()).isEqualTo(CONTENT);
    }

    @Test
    void newBuildChangesTheHash() throws Exception {
        get("/api/android-app"); // nạp cache bằng bản cũ
        byte[] newer = CONTENT.clone();
        newer[0] = 'Q'; // cùng kích thước, chỉ khác thời điểm sửa
        write(newer, Instant.parse("2026-02-02T00:00:00Z"));
        assertThat(json.readTree(get("/api/android-app").body()).get("sha256").asString()).isEqualTo(sha256(newer));
    }

    @Test
    void missingFileIsReportedAndGives404() throws Exception {
        Files.delete(dir.resolve("app.apk"));
        var info = get("/api/android-app");
        assertThat(info.statusCode()).isEqualTo(200);
        assertThat(json.readTree(info.body()).get("available").asBoolean()).isFalse();
        assertThat(get(DOWNLOAD).statusCode()).isEqualTo(404);
    }
}
