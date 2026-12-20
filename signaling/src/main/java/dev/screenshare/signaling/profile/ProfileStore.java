package dev.screenshare.signaling.profile;

import java.util.Optional;

/**
 * Hồ sơ người dùng (hiện chỉ có tên hiển thị, VD18). Là interface để khi chat có DB thì đổi implement mà không
 * sửa nơi gọi.
 */
public interface ProfileStore {

    Optional<String> displayName(String username);

    /** name rỗng / toàn khoảng trắng = xoá tên (quay về dùng username). Tên không hợp lệ → IllegalArgumentException. */
    void setDisplayName(String username, String name);

    /** Chuẩn hoá + kiểm tra tên (xem JsonFileProfileStore.normalize); trả null nếu tên không hợp lệ. Rỗng → "". */
    static String validate(String raw) {
        return JsonFileProfileStore.normalize(raw);
    }
}
