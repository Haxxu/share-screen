package dev.screenshare.signaling.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Angular tự xử lý routing phía client. Khi người xem mở thẳng /view/abc (hoặc F5),
 * trình duyệt hỏi server đường dẫn đó → trả về index.html để Angular tiếp quản.
 */
@Controller
public class SpaController {

    // Liệt kê rõ từng route (không dùng /** bắt hết): đường dẫn lạ vẫn ra 404 thật, /api/* và /ws không bị nuốt.
    @GetMapping({"/share", "/view", "/view/{code}", "/login", "/app", "/app/{serverId}", "/download", "/spike/voice"})
    public String index() {
        return "forward:/index.html";
    }
}
