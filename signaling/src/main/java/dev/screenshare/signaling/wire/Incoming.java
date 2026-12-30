package dev.screenshare.signaling.wire;

import tools.jackson.databind.JsonNode;

/**
 * Tin client gửi lên (cả room lẫn voice). Field nào không dùng thì null.
 * Nằm ở package riêng để ws ↔ voice không phải import vòng tròn của nhau.
 */
public record Incoming(String type, String code, String viewerId, String to, String password, String ownerToken,
        Boolean connected, Boolean mobile, JsonNode data,
        // Voice (docs/VOICE.md §7): kênh, người stream, tên hiển thị. Danh tính KHÔNG lấy từ tin, chỉ từ cookie.
        String channel, String streamer, String displayName,
        // Voice: trạng thái mic/tai nghe (voice-state; voice-join có thể kèm để khởi tạo).
        Boolean muted, Boolean deafened,
        // voice-kick: người bị kick (đích do admin chỉ định, không phải danh tính người gửi).
        String username,
        // voice-stream-watch / voice-stream-view: chất lượng người xem xin cho riêng mình (ViewRequest kiểm và kẹp).
        JsonNode view) {}
