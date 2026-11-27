package dev.screenshare.signaling.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Angular tự xử lý routing phía client. Khi người xem mở thẳng /view/abc (hoặc F5),
 * trình duyệt hỏi server đường dẫn đó → trả về index.html để Angular tiếp quản.
 */
@Controller
public class SpaController {

    @GetMapping({"/share", "/view", "/view/{code}"})
    public String index() {
        return "forward:/index.html";
    }
}
