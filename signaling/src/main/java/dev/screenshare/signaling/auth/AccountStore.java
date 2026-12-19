package dev.screenshare.signaling.auth;

/** Nguồn tài khoản. Hiện đọc từ config; khi có chat/DB thì chỉ cần thay bản cài đặt, nơi dùng không đổi. */
public interface AccountStore {

    /** Đúng username + mật khẩu? Username lạ vẫn tốn thời gian BCrypt như username thật (không lộ ai tồn tại). */
    boolean verify(String username, String password);

    boolean exists(String username);
}
