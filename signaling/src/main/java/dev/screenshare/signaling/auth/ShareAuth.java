package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.SignalingProperties;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Mật khẩu cho người SHARE (GĐ5). Người xem không cần: họ đã có mã phòng 128 bit.
 *
 * Vì sao kiểm tra ở backend: kiểm tra trong Angular thì ai cũng bỏ qua được (mở DevTools, gửi thẳng
 * tin "create-room" qua WebSocket). Server là nơi duy nhất người dùng không sửa được.
 *
 * Không dùng BCrypt ở đây: BCrypt dành cho mật khẩu LƯU TRONG DATABASE (lộ DB thì kẻ tấn công phải
 * đoán từng cái, rất chậm). Ở đây chỉ có 1 bí mật nằm trong file local, cùng mức tin cậy với TURN token.
 * Nhưng vẫn phải chống đoán mò → giới hạn số lần sai.
 */
@Component
public class ShareAuth {

    public enum Result { OK, REQUIRED, WRONG, LOCKED }

    private static final Logger log = LoggerFactory.getLogger(ShareAuth.class);
    static final int MAX_FAILURES = 10;
    static final Duration WINDOW = Duration.ofMinutes(1);
    static final Duration LOCK = Duration.ofMinutes(5);

    /** SHA-256 của mật khẩu thật, null = không bật mật khẩu. */
    private final byte[] expected;
    private final Clock clock;
    private final Deque<Instant> failures = new ArrayDeque<>();
    private Instant lockedUntil = Instant.MIN;

    @Autowired
    public ShareAuth(SignalingProperties props) {
        this(props.sharePassword(), Clock.systemUTC());
    }

    ShareAuth(String password, Clock clock) {
        this.expected = password == null || password.isBlank() ? null : sha256(password);
        this.clock = clock;
        log.info("Mật khẩu trang Share: {}", enabled() ? "BẬT" : "TẮT (ai có link tunnel cũng tạo phòng được)");
    }

    public boolean enabled() {
        return expected != null;
    }

    /** synchronized: nhiều WebSocket gọi cùng lúc, bộ đếm lần sai phải đúng (chữ Đúng). */
    public synchronized Result check(String supplied) {
        if (!enabled()) return Result.OK;
        Instant now = clock.instant();
        if (now.isBefore(lockedUntil)) return Result.LOCKED;
        if (supplied == null || supplied.isEmpty()) return Result.REQUIRED;

        // So sánh hash (cùng độ dài 32 byte) bằng MessageDigest.isEqual: thời gian so sánh KHÔNG phụ thuộc
        // vào việc sai ở ký tự thứ mấy. equals() dừng ngay ở byte khác đầu tiên → đo thời gian phản hồi
        // là đoán dần được từng ký tự (timing attack).
        if (MessageDigest.isEqual(expected, sha256(supplied))) {
            return Result.OK;
        }

        failures.addLast(now);
        while (!failures.isEmpty() && failures.peekFirst().isBefore(now.minus(WINDOW))) {
            failures.removeFirst();
        }
        if (failures.size() >= MAX_FAILURES) {
            lockedUntil = now.plus(LOCK);
            failures.clear();
            log.warn("Sai mật khẩu Share {} lần trong {} phút → khoá tạo phòng {} phút",
                    MAX_FAILURES, WINDOW.toMinutes(), LOCK.toMinutes());
            return Result.LOCKED;
        }
        // Không log mật khẩu đã nhập: có thể chính là mật khẩu thật gõ nhầm 1 ký tự.
        log.warn("Sai mật khẩu Share ({}/{} trong 1 phút)", failures.size(), MAX_FAILURES);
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
