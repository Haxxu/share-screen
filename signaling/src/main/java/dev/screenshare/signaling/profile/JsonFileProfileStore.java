package dev.screenshare.signaling.profile;

import dev.screenshare.signaling.VoiceProperties;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Tên hiển thị lưu trong một file JSON nhỏ (VD18): {"version":1,"displayNames":{"alice":"Alice"}}.
 * Đọc file MỘT lần lúc khởi động, sau đó giữ bản trong RAM; mỗi lần đổi ghi lại cả file (vài người dùng → vài trăm byte).
 */
@Component
public class JsonFileProfileStore implements ProfileStore {

    private static final Logger log = LoggerFactory.getLogger(JsonFileProfileStore.class);
    static final int MAX_CODE_POINTS = 32;

    private final Path file;
    private final ObjectMapper json = new ObjectMapper();
    /** Đọc không cần khoá (handler gọi mỗi lần dựng voice-servers); ghi tuần tự qua synchronized. */
    private final Map<String, String> names = new ConcurrentHashMap<>();
    /** File lúc khởi động đọc không được: KHÔNG ghi đè cho tới lần set thành công đầu tiên, và khi đó giữ bản sao. */
    private boolean corruptOnDisk;

    @Autowired
    public JsonFileProfileStore(VoiceProperties props) {
        this(Path.of(props.profilesFile()));
    }

    public JsonFileProfileStore(Path file) {
        this.file = file.toAbsolutePath();
        load();
    }

    private void load() {
        if (!Files.exists(file)) return;
        try {
            JsonNode root = json.readTree(Files.readString(file, java.nio.charset.StandardCharsets.UTF_8));
            JsonNode map = root.path("displayNames");
            if (!map.isObject()) throw new IllegalStateException("thiếu object displayNames");
            map.properties().forEach(e -> {
                if (e.getValue().isString()) names.put(e.getKey(), e.getValue().asString());
            });
            log.info("profiles: loaded {} display name(s) from {}", names.size(), file);
        } catch (Exception e) {
            // Hỏng file (vd: mất điện lúc ghi bằng công cụ khác, sửa tay sai) không được làm app không chạy:
            // dùng username, và chưa đụng vào file để người dùng còn cứu được.
            names.clear();
            corruptOnDisk = true;
            log.warn("profiles: cannot read {} ({}), falling back to usernames", file, e.toString());
        }
    }

    @Override
    public Optional<String> displayName(String username) {
        return Optional.ofNullable(names.get(username));
    }

    @Override
    public synchronized void setDisplayName(String username, String name) {
        String clean = normalize(name);
        if (clean == null) throw new IllegalArgumentException("BAD_NAME");
        String previous = clean.isEmpty() ? names.remove(username) : names.put(username, clean);
        try {
            if (corruptOnDisk) {
                Path backup = file.resolveSibling(file.getFileName() + ".corrupt-" + Instant.now().toEpochMilli());
                Files.copy(file, backup, StandardCopyOption.REPLACE_EXISTING);
                log.warn("profiles: kept a copy of the unreadable file at {}", backup);
            }
            write();
            corruptOnDisk = false;
        } catch (IOException e) {
            // Ghi lỗi → trả RAM về như cũ để RAM và file không lệch nhau.
            if (previous == null) names.remove(username);
            else names.put(username, previous);
            throw new UncheckedIOException(e);
        }
    }

    /**
     * Ghi file tạm CÙNG thư mục rồi rename đè. Rename trong cùng một volume là một bước của hệ điều hành: mất điện
     * giữa chừng thì file đích còn nguyên bản cũ hoặc đã là bản mới, không bao giờ là bản ghi dở (ghi thẳng vào file
     * đích thì cắt điện lúc đang ghi sẽ để lại file cụt). Phải cùng thư mục vì rename khác volume không atomic.
     */
    private void write() throws IOException {
        Path dir = file.getParent();
        Files.createDirectories(dir);
        Map<String, Object> doc = new java.util.LinkedHashMap<>();
        doc.put("version", 1);
        doc.put("displayNames", new TreeMap<>(names));
        Path tmp = Files.createTempFile(dir, file.getFileName() + ".", ".tmp");
        try {
            Files.writeString(tmp, json.writeValueAsString(doc), java.nio.charset.StandardCharsets.UTF_8);
            try {
                Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            Files.deleteIfExists(tmp); // chỉ còn khi move thất bại
        }
    }

    /**
     * Cắt khoảng trắng hai đầu, 1–32 code point, không ký tự điều khiển / ngắt dòng / bidi override (chặn
     * giả mạo hướng chữ). Rỗng → "" (nghĩa là xoá). Không hợp lệ → null.
     */
    static String normalize(String raw) {
        if (raw == null) return null;
        String s = raw.strip();
        if (s.isEmpty()) return "";
        if (s.codePointCount(0, s.length()) > MAX_CODE_POINTS) return null;
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isISOControl(cp) || cp == 0x2028 || cp == 0x2029
                    || (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069)) {
                return null;
            }
        }
        return s;
    }
}
