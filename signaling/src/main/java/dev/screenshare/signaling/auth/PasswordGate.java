package dev.screenshare.signaling.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Một mật khẩu + chống đoán mò. Dùng cho 2 chỗ: người SHARE (tạo phòng) và người XEM (vào phòng).
 *
 * Vì sao kiểm tra ở backend: kiểm tra trong Angular thì ai cũng bỏ qua được (DevTools, gửi thẳng tin qua
 * WebSocket). Server là nơi duy nhất người dùng không sửa được.
 *
 * Đếm sai THEO TỪNG CLIENT (IP): bản đầu đếm chung toàn server → bot nhập sai 10 lần là khoá luôn bạn bè thật
 * (một kiểu tấn công từ chối dịch vụ). Giờ bot chỉ tự khoá chính nó.
 *
 * Không dùng BCrypt: BCrypt dành cho mật khẩu LƯU TRONG DATABASE. Ở đây chỉ có 1 bí mật trong file local.
 */
public class PasswordGate {

    public enum Result { OK, REQUIRED, WRONG, LOCKED }

    private static final Logger log = LoggerFactory.getLogger(PasswordGate.class);
    static final int MAX_FAILURES = 10;
    static final Duration WINDOW = Duration.ofMinutes(1);
    static final Duration LOCK = Duration.ofMinutes(5);
    /** Giới hạn số client theo dõi: bot đổi IP liên tục cũng không làm phình bộ nhớ. */
    private static final int MAX_TRACKED_CLIENTS = 10_000;

    private final String name;
    /** SHA-256 của mật khẩu thật, null = không bật mật khẩu. */
    private final byte[] expected;
    private final Clock clock;
    private final Map<String, Deque<Instant>> failures = new HashMap<>();
    private final Map<String, Instant> lockedUntil = new HashMap<>();

    public PasswordGate(String name, String password, Clock clock) {
        this.name = name;
        this.expected = password == null || password.isBlank() ? null : sha256(password);
        this.clock = clock;
        log.info("Password for {}: {}", name, enabled() ? "ON" : "OFF");
    }

    public boolean enabled() {
        return expected != null;
    }

    /**
     * @param client khoá nhận diện client (IP thật lấy từ header CF-Connecting-IP của Cloudflare).
     * synchronized: nhiều WebSocket gọi cùng lúc, bộ đếm phải đúng (chữ Đúng).
     */
    public synchronized Result check(String supplied, String client) {
        if (!enabled()) return Result.OK;
        Instant now = clock.instant();
        Instant until = lockedUntil.get(client);
        if (until != null) {
            if (now.isBefore(until)) return Result.LOCKED;
            lockedUntil.remove(client);
        }
        if (supplied == null || supplied.isEmpty()) return Result.REQUIRED;

        // MessageDigest.isEqual trên 2 hash cùng độ dài: thời gian so sánh KHÔNG phụ thuộc ký tự sai ở đâu.
        // equals() dừng ngay ở byte khác đầu tiên → đo thời gian là đoán dần được (timing attack).
        if (MessageDigest.isEqual(expected, sha256(supplied))) {
            failures.remove(client);
            return Result.OK;
        }

        if (failures.size() >= MAX_TRACKED_CLIENTS && !failures.containsKey(client)) {
            failures.clear(); // đơn giản: quá nhiều client lạ → reset, vẫn còn lockedUntil cho kẻ đã bị khoá
        }
        Deque<Instant> mine = failures.computeIfAbsent(client, k -> new ArrayDeque<>());
        mine.addLast(now);
        while (!mine.isEmpty() && mine.peekFirst().isBefore(now.minus(WINDOW))) {
            mine.removeFirst();
        }
        if (mine.size() >= MAX_FAILURES) {
            lockedUntil.put(client, now.plus(LOCK));
            failures.remove(client);
            log.warn("Password for {}: client {} failed {} times within {} min, locked for {} min",
                    name, client, MAX_FAILURES, WINDOW.toMinutes(), LOCK.toMinutes());
            return Result.LOCKED;
        }
        // Không log mật khẩu đã nhập: có thể chính là mật khẩu thật gõ nhầm 1 ký tự.
        log.warn("Password for {}: client {} entered a wrong password ({}/{} within 1 min)", name, client, mine.size(), MAX_FAILURES);
        return Result.WRONG;
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
