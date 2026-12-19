package dev.screenshare.signaling.auth;

import jakarta.servlet.http.HttpServletRequest;

/**
 * IP thật của client. Đi qua Cloudflare Tunnel thì địa chỉ kết nối luôn là 127.0.0.1 (cloudflared), IP thật nằm
 * ở header CF-Connecting-IP. Tin header này được vì server chỉ nghe 127.0.0.1: từ ngoài không gọi thẳng vào được,
 * mọi request đều phải qua Cloudflare (xem SignalingHandler).
 */
final class ClientIp {

    private ClientIp() {}

    static String of(HttpServletRequest request) {
        String cf = request.getHeader("CF-Connecting-IP");
        return cf != null && !cf.isBlank() ? cf : request.getRemoteAddr();
    }
}
