package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.SignalingProperties;
import dev.screenshare.signaling.VoiceProperties;
import dev.screenshare.signaling.profile.ProfileStore;
import dev.screenshare.signaling.voice.VoiceHandler;
import dev.screenshare.signaling.ws.SignalingHandler;
import java.util.LinkedHashMap;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.cors.CorsConfiguration;

/**
 * Đăng nhập voice (VOICE.md §7). Mật khẩu và token KHÔNG bao giờ được ghi log.
 */
@RestController
@RequestMapping("/api")
public class AuthController {

    private static final Logger log = LoggerFactory.getLogger(AuthController.class);
    public static final String SESSION_COOKIE = "session";

    public record LoginRequest(String username, String password) {}

    public record DisplayNameRequest(String displayName) {}

    private final AccountStore accounts;
    private final SessionTokens tokens;
    private final FailureLimiter limiter;
    private final VoiceProperties voice;
    private final ProfileStore profiles;
    private final VoiceHandler voiceHandler;
    /** Dùng lại bộ so khớp Origin pattern của Spring (cùng luật với /ws: "http://localhost:*", "https://*.x.com"). */
    private final CorsConfiguration originPolicy = new CorsConfiguration();

    public AuthController(AccountStore accounts, SessionTokens tokens, FailureLimiter loginLimiter,
            VoiceProperties voice, SignalingProperties signaling, ProfileStore profiles, VoiceHandler voiceHandler) {
        this.profiles = profiles;
        this.voiceHandler = voiceHandler;
        this.accounts = accounts;
        this.tokens = tokens;
        this.limiter = loginLimiter;
        this.voice = voice;
        originPolicy.setAllowedOriginPatterns(signaling.allowedOrigins());
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody LoginRequest body, HttpServletRequest request) {
        if (!originAllowed(request)) return forbidden();
        String client = ClientIp.of(request);
        if (limiter.isLocked(client)) return json(HttpStatus.TOO_MANY_REQUESTS, "LOCKED");

        if (!accounts.verify(body.username(), body.password())) {
            int count = limiter.recordFailure(client);
            log.warn("Login: client {} failed ({}/{} within 1 min)", SignalingHandler.maskIp(client), count,
                    FailureLimiter.MAX_FAILURES);
            // Cùng một lỗi cho "sai mật khẩu" và "không có user này": không cho dò tên tài khoản.
            return count >= FailureLimiter.MAX_FAILURES ? json(HttpStatus.TOO_MANY_REQUESTS, "LOCKED")
                    : json(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS");
        }
        limiter.reset(client);
        log.info("Login: {} logged in", body.username());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, cookie(tokens.issue(body.username()), tokens.ttl()).toString())
                .build();
    }

    @GetMapping("/me")
    public ResponseEntity<?> me(HttpServletRequest request) {
        Optional<String> user = currentUser(request);
        if (user.isEmpty()) return json(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("username", user.get());
        body.put("displayName", profiles.displayName(user.get()).orElse(null));
        body.put("admin", voice.admins().contains(user.get()));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    /**
     * Đổi tên hiển thị của chính mình (VD18). Danh tính vẫn là username; tên chỉ để hiển thị (client render bằng
     * interpolation, không innerHTML). `displayName` null hoặc trống = xoá tên; quá dài / ký tự lạ → 400 BAD_NAME.
     */
    @PutMapping("/me/display-name")
    public ResponseEntity<?> setDisplayName(@RequestBody DisplayNameRequest body, HttpServletRequest request) {
        if (!originAllowed(request)) return forbidden();
        Optional<String> user = currentUser(request);
        if (user.isEmpty()) return json(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED");
        // null hoặc chuỗi trống (kể cả chỉ có dấu cách) = XOÁ tên, quay về username. Ô nhập trống trên UI gửi "".
        String name = "";
        if (body.displayName() != null && !body.displayName().isBlank()) {
            name = ProfileStore.validate(body.displayName());
            if (name == null || name.isEmpty()) return json(HttpStatus.BAD_REQUEST, "BAD_NAME");
        }
        try {
            profiles.setDisplayName(user.get(), name);
        } catch (RuntimeException e) {
            log.error("Profile: cannot save display name of {}", user.get(), e);
            return json(HttpStatus.INTERNAL_SERVER_ERROR, "SAVE_FAILED");
        }
        log.info("Profile: {} changed display name", user.get());
        voiceHandler.profilesChanged();
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/logout")
    public ResponseEntity<?> logout(HttpServletRequest request) {
        if (!originAllowed(request)) return forbidden();
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE, cookie("", Duration.ZERO).toString())
                .build();
    }

    private Optional<String> currentUser(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return Optional.empty();
        for (Cookie c : cookies) {
            if (SESSION_COOKIE.equals(c.getName())) return tokens.verify(c.getValue());
        }
        return Optional.empty();
    }

    /**
     * POST phải có Origin khớp danh sách cho phép. SameSite=Strict đã chặn đa số CSRF, đây là lớp thứ hai
     * (và là lớp duy nhất với trình duyệt cũ không hiểu SameSite).
     */
    private boolean originAllowed(HttpServletRequest request) {
        String origin = request.getHeader(HttpHeaders.ORIGIN);
        return origin != null && originPolicy.checkOrigin(origin) != null;
    }

    private ResponseCookie cookie(String value, Duration maxAge) {
        return ResponseCookie.from(SESSION_COOKIE, value)
                .httpOnly(true) // JavaScript không đọc được → lỗi XSS không lấy được phiên
                .secure(voice.cookieSecure())
                .sameSite("Strict")
                .path("/")
                .maxAge(maxAge)
                .build();
    }

    private static ResponseEntity<?> forbidden() {
        return json(HttpStatus.FORBIDDEN, "FORBIDDEN_ORIGIN");
    }

    private static ResponseEntity<?> json(HttpStatus status, String error) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("error", error));
    }
}
