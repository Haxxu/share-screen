package dev.screenshare.signaling.web;

import dev.screenshare.signaling.auth.SessionTokens;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * Tải app Android (docs/ANDROID.md). APK nằm NGOÀI jar: build app mới là trang tải có ngay, không build lại server.
 *
 * CHỈ người đã đăng nhập mới tải được (cùng phiên với /api/me). Kiểm tra phiên TRƯỚC khi đụng tới file, nên người lạ
 * không biết được server có APK hay không. Ẩn nút ở Angular không phải là bảo vệ; chỗ chặn thật là ở đây.
 * Request không đưa vào tên file hay đường dẫn nào (chỉ đúng một file trong config) → không có path traversal.
 */
@RestController
public class AndroidAppController {

    static final String FILE_NAME = "screen-share-android.apk";
    private static final MediaType APK = MediaType.parseMediaType("application/vnd.android.package-archive");
    private static final Logger log = LoggerFactory.getLogger(AndroidAppController.class);

    public record AppInfo(boolean available, Long sizeBytes, String sha256, Instant updatedAt) {
        static final AppInfo NONE = new AppInfo(false, null, null, null);
    }

    /** Một "phiên bản" của file = kích thước + thời điểm sửa. Đổi một trong hai là tính lại SHA-256. */
    private record Version(long size, Instant modified, String sha256) {}

    /**
     * private, no-store cho mọi trả lời: Cloudflare mặc định cache đuôi .apk, nếu để cache được thì bản do người đã
     * đăng nhập tải có thể được trả cho người lạ từ edge mà không hề hỏi tới server này.
     */
    private static final CacheControl NO_CACHE_ANYWHERE = CacheControl.noStore().cachePrivate();

    private final SessionTokens tokens;
    private final Path apk;
    private Version cached; // chỉ đọc/ghi trong current() (synchronized)

    public AndroidAppController(SessionTokens tokens,
            @Value("${signaling.android-apk:android/dist/screen-share-android.apk}") String path) {
        this.tokens = tokens;
        this.apk = Path.of(path);
    }

    @GetMapping("/api/android-app")
    public ResponseEntity<?> info(HttpServletRequest request) {
        if (tokens.currentUser(request).isEmpty()) return unauthorized();
        Version v = current();
        AppInfo body = v == null ? AppInfo.NONE : new AppInfo(true, v.size(), v.sha256(), v.modified());
        return ResponseEntity.ok().cacheControl(NO_CACHE_ANYWHERE).body(body);
    }

    @GetMapping("/download/" + FILE_NAME)
    public ResponseEntity<?> download(HttpServletRequest request,
            @RequestHeader(name = HttpHeaders.IF_RANGE, required = false) String ifRange) throws IOException {
        if (tokens.currentUser(request).isEmpty()) return unauthorized();
        Version v = current();
        if (v == null) return ResponseEntity.notFound().cacheControl(NO_CACHE_ANYWHERE).build();

        // FileSystemResource được chép theo từng khúc nhỏ, không nạp cả file vào heap (-Xmx96m); Spring tự xử lý header
        // Range → 206. Ta không phát ETag (no-store), nên không thể xác nhận If-Range còn đúng bản file: khi có
        // If-Range thì gửi lại cả file (InputStreamResource = Spring bỏ qua Range), tránh ghép hai bản thành APK hỏng.
        Resource body = ifRange != null ? new InputStreamResource(Files.newInputStream(apk)) : new FileSystemResource(apk);
        return ResponseEntity.ok()
                .contentType(APK)
                .contentLength(v.size())
                .cacheControl(NO_CACHE_ANYWHERE)
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(FILE_NAME).build().toString())
                .body(body);
    }

    private static ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(NO_CACHE_ANYWHERE)
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("error", "UNAUTHORIZED"));
    }

    /**
     * Thông tin file hiện tại, null nếu chưa có. SHA-256 chỉ tính một lần cho mỗi phiên bản file;
     * synchronized để nhiều người mở trang cùng lúc không cùng băm một file.
     */
    private synchronized Version current() {
        try {
            BasicFileAttributes before = Files.readAttributes(apk, BasicFileAttributes.class);
            if (!before.isRegularFile() || before.size() == 0) return null;
            Instant modified = before.lastModifiedTime().toInstant();
            if (cached != null && cached.size() == before.size() && cached.modified().equals(modified)) return cached;

            String sha256 = sha256(apk);
            BasicFileAttributes after = Files.readAttributes(apk, BasicFileAttributes.class);
            // File đang được ghi dở (đang build APK): coi như chưa có, lần sau tính lại.
            if (after.size() != before.size() || !after.lastModifiedTime().equals(before.lastModifiedTime())) return null;
            cached = new Version(before.size(), modified, sha256);
            return cached;
        } catch (java.nio.file.NoSuchFileException e) {
            return null;
        } catch (IOException e) {
            log.warn("Cannot read the Android APK: {}", e.getClass().getSimpleName()); // không log đường dẫn máy
            return null;
        }
    }

    private static String sha256(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) digest.update(buffer, 0, n);
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e); // mọi JDK đều có SHA-256
        }
    }
}
