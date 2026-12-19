package dev.screenshare.signaling.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;

/**
 * Chống đoán mò THEO TỪNG CLIENT (IP): sai 10 lần trong 1 phút → khoá 5 phút.
 * Dùng chung cho PasswordGate (share/view) và /api/login (voice), để hai nơi không lệch luật.
 *
 * Đếm theo IP chứ không đếm chung toàn server: đếm chung thì bot sai 10 lần là khoá luôn bạn bè thật.
 * synchronized: nhiều request/WebSocket gọi cùng lúc, bộ đếm phải đúng (chữ Đúng).
 */
public class FailureLimiter {

    static final int MAX_FAILURES = 10;
    static final Duration WINDOW = Duration.ofMinutes(1);
    static final Duration LOCK = Duration.ofMinutes(5);
    /** Giới hạn số client theo dõi: bot đổi IP liên tục cũng không làm phình bộ nhớ. */
    private static final int MAX_TRACKED_CLIENTS = 10_000;

    private final Clock clock;
    private final Map<String, Deque<Instant>> failures = new HashMap<>();
    private final Map<String, Instant> lockedUntil = new HashMap<>();

    public FailureLimiter(Clock clock) {
        this.clock = clock;
    }

    /** Client đang bị khoá? Hết hạn khoá thì tự gỡ. */
    public synchronized boolean isLocked(String client) {
        Instant until = lockedUntil.get(client);
        if (until == null) return false;
        if (clock.instant().isBefore(until)) return true;
        lockedUntil.remove(client);
        return false;
    }

    /** Ghi một lần sai. Trả về số lần sai trong cửa sổ 1 phút; đủ MAX_FAILURES thì client bị khoá luôn. */
    public synchronized int recordFailure(String client) {
        Instant now = clock.instant();
        if (failures.size() >= MAX_TRACKED_CLIENTS && !failures.containsKey(client)) {
            failures.clear(); // đơn giản: quá nhiều client lạ → reset, vẫn còn lockedUntil cho kẻ đã bị khoá
        }
        Deque<Instant> mine = failures.computeIfAbsent(client, k -> new ArrayDeque<>());
        mine.addLast(now);
        while (!mine.isEmpty() && mine.peekFirst().isBefore(now.minus(WINDOW))) {
            mine.removeFirst();
        }
        int count = mine.size();
        if (count >= MAX_FAILURES) {
            lockedUntil.put(client, now.plus(LOCK));
            failures.remove(client);
        }
        return count;
    }

    /** Đúng một lần thì xoá bộ đếm của client đó. */
    public synchronized void reset(String client) {
        failures.remove(client);
    }
}
