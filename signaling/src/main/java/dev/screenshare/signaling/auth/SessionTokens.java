package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.VoiceProperties;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.Optional;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Token đăng nhập KHÔNG lưu trên server (VD13): base64url(username|hạn) + "." + base64url(HMAC-SHA256).
 * Server restart không làm ai bị đăng xuất. Đánh đổi: không thu hồi riêng từng token được, chỉ có thể
 * xoá tài khoản hoặc đổi voice.session-secret (đăng xuất tất cả), đủ dùng cho nhóm bạn.
 */
public class SessionTokens {

    private static final Logger log = LoggerFactory.getLogger(SessionTokens.class);
    private static final Base64.Encoder ENC = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DEC = Base64.getUrlDecoder();
    private static final int MIN_SECRET_CHARS = 32;

    private final byte[] secret;
    private final Duration ttl;
    private final AccountStore accounts;
    private final Clock clock;

    public SessionTokens(VoiceProperties props, AccountStore accounts, Clock clock) {
        this.accounts = accounts;
        this.clock = clock;
        this.ttl = props.sessionTtl();
        String configured = props.sessionSecret();
        if (configured == null || configured.isBlank()) {
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            this.secret = random;
            // Không log chính secret.
            log.warn("voice.session-secret is not set: using a random secret, sessions will NOT survive a restart");
        } else if (configured.length() < MIN_SECRET_CHARS) {
            throw new IllegalStateException(
                    "voice.session-secret must be at least " + MIN_SECRET_CHARS + " characters (got " + configured.length() + ")");
        } else {
            this.secret = configured.getBytes(StandardCharsets.UTF_8);
        }
    }

    public Duration ttl() {
        return ttl;
    }

    public String issue(String username) {
        long expires = clock.instant().plus(ttl).getEpochSecond();
        String payload = ENC.encodeToString((username + "|" + expires).getBytes(StandardCharsets.UTF_8));
        return payload + "." + ENC.encodeToString(hmac(payload));
    }

    /** Hợp lệ (đúng chữ ký, chưa hết hạn, tài khoản còn tồn tại) → username. Mọi lỗi khác → rỗng. */
    public Optional<String> verify(String token) {
        if (token == null) return Optional.empty();
        int dot = token.indexOf('.');
        if (dot <= 0 || dot == token.length() - 1) return Optional.empty();
        String payload = token.substring(0, dot);
        try {
            byte[] sig = DEC.decode(token.substring(dot + 1));
            // isEqual: thời gian không phụ thuộc vị trí byte sai đầu tiên (equals() thì có).
            if (!MessageDigest.isEqual(hmac(payload), sig)) return Optional.empty();
            String[] parts = new String(DEC.decode(payload), StandardCharsets.UTF_8).split("\\|");
            if (parts.length != 2) return Optional.empty();
            long expires = Long.parseLong(parts[1]);
            if (clock.instant().getEpochSecond() >= expires) return Optional.empty();
            return accounts.exists(parts[0]) ? Optional.of(parts[0]) : Optional.empty();
        } catch (IllegalArgumentException e) { // base64 hỏng hoặc số hỏng
            return Optional.empty();
        }
    }

    /** Người đang đăng nhập theo cookie phiên của request. Mọi endpoint HTTP cần đăng nhập đều hỏi qua đây. */
    public Optional<String> currentUser(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return Optional.empty();
        for (Cookie c : cookies) {
            if (AuthController.SESSION_COOKIE.equals(c.getName())) return verify(c.getValue());
        }
        return Optional.empty();
    }

    private byte[] hmac(String payload) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            return mac.doFinal(payload.getBytes(StandardCharsets.US_ASCII));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
