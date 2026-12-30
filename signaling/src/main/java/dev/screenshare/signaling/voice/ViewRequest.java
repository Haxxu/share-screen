package dev.screenshare.signaling.voice;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import tools.jackson.databind.JsonNode;

/**
 * Người xem xin chất lượng nhẹ hơn cho RIÊNG mình (docs/ANDROID.md AD10). Server không lưu gì (stateless): chỉ kiểm
 * kiểu, kẹp giá trị rồi chuyển cho người phát. Chỉ 4 field dưới đây được đi tiếp, field lạ bị bỏ.
 *
 * @param maxShortSide cạnh NGẮN tối đa (0 = không giới hạn) — cạnh ngắn để luồng dọc của điện thoại co đúng
 * @param maxFps       fps tối đa (0 = không giới hạn)
 * @param paused       trang đang ẩn: tạm ngừng gửi hình, tiếng vẫn gửi
 * @param mobile       người xem là điện thoại (người phát ưu tiên H.264)
 */
public record ViewRequest(int maxShortSide, int maxFps, boolean paused, boolean mobile) {

    static final int MIN_SHORT_SIDE = 144;
    static final int MAX_SHORT_SIDE = 4320;
    static final int MIN_FPS = 5;
    static final int MAX_FPS = 120;

    /** Rỗng = sai kiểu (không phải object, số không phải số, cờ không phải boolean). Field thiếu/null = mặc định. */
    public static Optional<ViewRequest> parse(JsonNode view) {
        if (view == null || !view.isObject()) return Optional.empty();
        JsonNode side = view.get("maxShortSide");
        JsonNode fps = view.get("maxFps");
        JsonNode paused = view.get("paused");
        JsonNode mobile = view.get("mobile");
        if (!numberOrAbsent(side) || !numberOrAbsent(fps) || !booleanOrAbsent(paused) || !booleanOrAbsent(mobile)) {
            return Optional.empty();
        }
        return Optional.of(new ViewRequest(clamp(side, MIN_SHORT_SIDE, MAX_SHORT_SIDE), clamp(fps, MIN_FPS, MAX_FPS),
                paused != null && paused.asBoolean(false), mobile != null && mobile.asBoolean(false)));
    }

    public Map<String, Object> toWire() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("maxShortSide", maxShortSide);
        out.put("maxFps", maxFps);
        out.put("paused", paused);
        out.put("mobile", mobile);
        return out;
    }

    private static boolean numberOrAbsent(JsonNode n) {
        return n == null || n.isNull() || n.isNumber();
    }

    private static boolean booleanOrAbsent(JsonNode n) {
        return n == null || n.isNull() || n.isBoolean();
    }

    /** ≤ 0 (hoặc thiếu) = không giới hạn; còn lại kẹp vào [min, max]. Dùng double để số khổng lồ không tràn int. */
    private static int clamp(JsonNode n, int min, int max) {
        if (n == null || n.isNull()) return 0;
        double v = n.asDouble();
        if (!(v > 0)) return 0;
        return (int) Math.max(min, Math.min(max, v));
    }
}
