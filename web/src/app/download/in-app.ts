/**
 * Trang đang chạy bên trong app Android? App gắn đối tượng AndroidCall vào window (addWebMessageListener, ANDROID.md AD5).
 * Trong app thì không mời "tải app" nữa.
 */
export const IN_ANDROID_APP = 'AndroidCall' in window;
