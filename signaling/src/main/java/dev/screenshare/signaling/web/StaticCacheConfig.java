package dev.screenshare.signaling.web;

import java.time.Duration;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Cache cho file tĩnh của Angular.
 *
 * Bug GĐ4: file trong jar có Last-Modified = 1980 và không có Cache-Control → trình duyệt tự đoán
 * ("heuristic caching" ≈ 10% tuổi file ≈ vài năm) → cứ dùng index.html CŨ, không thấy giao diện mới.
 *
 * Cách chuẩn cho SPA:
 *  - index.html: no-cache (lần nào cũng hỏi lại server, file nhỏ)
 *  - main-ABC123.js / styles-XYZ.css: tên có hash nội dung, đổi code là đổi tên → cache 1 năm thoải mái
 */
@Configuration
public class StaticCacheConfig implements WebMvcConfigurer {

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/index.html")
                .addResourceLocations("classpath:/static/")
                .setCacheControl(CacheControl.noCache())
                // Bug thứ hai (voice V1b): no-cache = "hỏi lại server", và server trả lời bằng Last-Modified. Mọi bản
                // build đều có cùng ngày 1980 (reproducible build) → server luôn trả 304 Not Modified → trình duyệt
                // giữ index.html CŨ mãi, trỏ tới main-*.js cũ. Tắt Last-Modified: lần nào cũng trả file (≈1 KB).
                .setUseLastModified(false);
        registry.addResourceHandler("/*.js", "/*.css")
                .addResourceLocations("classpath:/static/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable());
    }
}
