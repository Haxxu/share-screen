package dev.screenshare.signaling.auth;

import dev.screenshare.signaling.VoiceProperties;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * Tài khoản khai báo tay trong secrets.properties: voice.users.<tên>=<BCrypt hash>. Bạn bè ít nên không cần đăng ký.
 * Sai định dạng → app KHÔNG khởi động và nói rõ dòng nào sai (lỗi im lặng ở chỗ đăng nhập khó dò hơn nhiều).
 */
@Component
public class ConfigAccountStore implements AccountStore {

    private static final Logger log = LoggerFactory.getLogger(ConfigAccountStore.class);
    static final Pattern USERNAME = Pattern.compile("[a-z0-9_]{2,20}");
    static final int MAX_BCRYPT_BYTES = 72;
    private static final Pattern BCRYPT =Pattern.compile("\\$2[aby]\\$\\d{2}\\$[./A-Za-z0-9]{53}");
    /**
     * Hash giả (của một mật khẩu bỏ đi): username lạ cũng chạy BCrypt một lần, nên thời gian phản hồi
     * không cho biết username nào tồn tại (timing side channel).
     */
    private static final String DUMMY_HASH = new BCryptPasswordEncoder().encode("dummy-password-never-matches");

    private final Map<String, String> hashes;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    public ConfigAccountStore(VoiceProperties props) {
        for (Map.Entry<String, String> e : props.users().entrySet()) {
            if (!USERNAME.matcher(e.getKey()).matches()) {
                throw new IllegalStateException("voice.users." + e.getKey()
                        + ": username must be 2-20 characters of a-z, 0-9 or _ (lowercase)");
            }
            String hash = e.getValue() == null ? "" : e.getValue().trim();
            if (!BCRYPT.matcher(hash).matches()) {
                throw new IllegalStateException("voice.users." + e.getKey()
                        + ": value is not a BCrypt hash. Create one with scripts\\add-user.ps1");
            }
        }
        this.hashes = Map.copyOf(props.users());
        log.info("Voice accounts: {}", hashes.size());
    }

    @Override
    public boolean verify(String username, String password) {
        String hash = username == null ? null : hashes.get(username);
        String supplied = password == null ? "" : password;
        // BCrypt chỉ dùng 72 byte đầu; Spring Security bản mới NÉM lỗi với mật khẩu dài hơn → sẽ thành HTTP 500.
        // Mật khẩu dài như vậy không thể là mật khẩu đúng (hash được tạo từ ≤ 72 byte) → so với hash giả rồi trả sai.
        boolean tooLong = supplied.getBytes(StandardCharsets.UTF_8).length > MAX_BCRYPT_BYTES;
        // Luôn chạy matches đúng 1 lần dù user có tồn tại hay không.
        boolean ok = encoder.matches(tooLong ? "x" : supplied, hash != null && !tooLong ? hash.trim() : DUMMY_HASH);
        return hash != null && !tooLong && ok;
    }

    @Override
    public boolean exists(String username) {
        return username != null && hashes.containsKey(username);
    }
}
