# Lộ trình

> 🇬🇧 [English](../ROADMAP.md) · 🇻🇳 **Tiếng Việt**

Mỗi giai đoạn: Làm gì · Review gì (chỗ code AI hay sai) · Học sâu · Tự phá · Xong khi.

## Tiến độ

Scope chi tiết (MVP / V2 / Later): xem [DESIGN.md §0](DESIGN.md).

**MVP**
- [ ] Giai đoạn 0: Đo trước khi code (còn: lần đo 3, người xem đo lại bằng speed test)
- [x] Giai đoạn D: High-level design MVP ([DESIGN.md](DESIGN.md))
- [ ] Giai đoạn 1: WebRTC giữa 2 tab, chưa có server. **Đã chạy được.** Còn: spike âm thanh/echo, ghi JOURNAL
- [ ] Giai đoạn 2: Signaling server bằng Spring Boot. **Code xong, tự phá tự động đã pass** (xem dưới). Còn: bạn thử với màn hình thật, đóng tab Share giữa chừng, ghi JOURNAL
- [ ] Giai đoạn 3: Qua internet. **Code xong** (STUN, hiện đường kết nối, keepalive WS, Origin cho tunnel). Còn: cài cloudflared, bạn bè xem thật, thử 4G, ghi JOURNAL
- [ ] Giai đoạn 4: Lên 1440p60 và đo bằng số. **Xong:** panel getStats, chọn độ phân giải (1440/1080/720) × fps (30/60/90) + Game/Chữ + codec (H264/AV1/VP9/VP8), đổi khi đang phát. Panel báo `cpu` với VP8 → thử H264/AV1. Còn: xác nhận encoder bằng card, clumsy, ghi JOURNAL

**V2**
- [ ] Giai đoạn 5: Đóng gói, chỉ bật khi dùng, bảo mật. **Xong:** `start.bat` một lệnh bật/tắt (Job Object), server chỉ nghe 127.0.0.1, sửa cache index.html, mật khẩu trang Share (backend, isEqual, khoá khi đoán). Còn: bạn đặt mật khẩu thật, ghi JOURNAL
- [ ] Giai đoạn 6: Chịu lỗi khi rớt mạng. **Code xong, tự phá đã pass:** tắt server khi đang xem (video không đứt, phòng tạo lại đúng mã), F5 trang Share (giữ phòng + link), ICE restart, P2P chết hẳn → viewer tự nối lại trong ~20 s. Còn: thử thật với rút dây mạng / đổi Wi-Fi, ghi JOURNAL

---

## Giai đoạn 0: Đo trước khi code
- **Làm gì:** đo upload buổi tối, 3 lần, lấy số thấp nhất. Người xem đo download. Cắm LAN nếu được.
  Ước lượng: 1080p60 khoảng 6–10 Mbps (upload nên ≥15), 1440p60 khoảng 10–18 Mbps (upload nên ≥25). Số thật đo ở GĐ4.
- **Học sâu:** bandwidth, latency, jitter (+ loaded latency / bufferbloat).
- **Xong khi:** viết được "Upload của tôi là X Mbps, mục tiêu là ...".

## Giai đoạn D: High-level design (xong)
- **Làm gì:** requirements theo 8 chữ Đ, scope MVP/V2/Later, back-of-envelope, sơ đồ, protocol, decisions, failure modes.
- **Kết quả:** [DESIGN.md](DESIGN.md). Quyết định chính: WebRTC P2P, server chỉ làm signaling, in-memory, mã phòng, server ở nhà + Cloudflare Tunnel.

## Giai đoạn 1: WebRTC giữa 2 tab, chưa có server
- **Làm gì:** Angular 2 trang (chia sẻ / xem). Trang chia sẻ dùng `getDisplayMedia` (có **preview**), `RTCPeerConnection`, tạo offer. Copy dán SDP bằng tay. Chạy localhost.
- **Spike:** share âm thanh hệ thống, kiểm tra echo giọng Discord và khả năng tách âm thanh theo window (DESIGN §1). **Kết quả:** có echo khi share âm thanh hệ thống → thêm chỉ báo nguồn âm thanh + cảnh báo + nút tắt gửi âm thanh.
- **Review gì:** xử lý ICE candidate; `stop()` track + `close()` connection khi dừng; gán `srcObject` đúng cách trong Angular.
- **Học sâu:** offer/answer, SDP, ICE.
- **Tự phá:** đóng tab chia sẻ; xem `chrome://webrtc-internals`.
- **Xong khi:** tab xem thấy màn hình mượt; tự giải thích được vì sao phải copy dán 2 lần.

## Giai đoạn 2: Signaling server bằng Spring Boot
- **Làm gì:** WebSocket thuần (`WebSocketHandler`). Phòng có mã, chuyển `offer` / `answer` / `ice-candidate` dạng JSON. Phòng lưu trong `ConcurrentHashMap`. Angular build xong đặt vào Spring Boot.
- **Theo design:** protocol ở DESIGN §5, `RoomRegistry` interface (D3), session mới thắng theo `viewerId`.
- **Review gì:** mã phòng sinh bằng `SecureRandom`, đủ dài; tối đa `maxViewers` (config, MVP = 1), kiểm tra atomic; xoá phòng khi WebSocket đóng; không gửi qua cùng session từ nhiều luồng; chặn tin sai định dạng / quá lớn.
- **Học sâu:** WebSocket khác HTTP; thread safety, `ConcurrentHashMap`; lifecycle WebSocket session trong Spring.
- **Tự phá:** mở 3 tab xem; tắt tab chia sẻ giữa chừng; gửi tin rác; thử đoán mã phòng.
- **Kết quả tự phá (2026-11-27, test tự động bằng sharer giả):**
  - Viewer thứ 2 (khác `viewerId`) → `ROOM_FULL` ✅ · Cùng `viewerId` mở tab mới → tab cũ đóng video, tab mới xem tiếp ✅ (đã sửa 1 bug: tab cũ vẫn giữ video)
  - Mã sai / mã ngắn → `ROOM_NOT_FOUND` ✅ · Ký tự lạ → `BAD_MESSAGE` ✅ · Rác → `BAD_JSON` / `UNKNOWN_TYPE` ✅ · Tin 100 KB → đóng 1009 ✅
  - Origin lạ → 403 ✅ · F5 `/view/{code}` → 200 ✅ · `create-room` 2 lần → cùng 1 phòng ✅
  - **Tắt Spring Boot khi đang xem → video vẫn chạy 30fps** ✅ (DESIGN #18)
  - Test race: 50 luồng join cùng lúc, chạy 20 lần → luôn đúng 1 người vào ✅
  - Chưa test: đóng tab Share thật giữa chừng (cần màn hình thật)
- **Xong khi:** người xem nhập mã là xem được; các bài tự phá đều xử lý đúng.

## Giai đoạn 3: Qua internet
- **Làm gì:** HTTPS bằng Cloudflare Tunnel. Thêm STUN công cộng. P2P không được thì chạy coturn (TURN) trên máy, mở port UDP.
- **Review gì:** TURN bắt buộc có xác thực, tốt nhất credential có thời hạn do Spring Boot cấp từng phiên; không ghi cứng secret trong Angular; dùng `wss://`.
- **Học sâu:** NAT, STUN, TURN, ICE; UDP so với TCP.
- **Tự phá:** người xem dùng 4G phát Wi-Fi; xem candidate được chọn là `host` / `srflx` / `relay`.
- **Xong khi:** bạn xem được từ nhà họ; biết kết nối đi P2P hay qua TURN.

## Giai đoạn 4: Lên 1440p60 và đo bằng số
- **Làm gì:** panel `getStats()` mỗi giây (độ phân giải, fps, bitrate, RTT, mất gói, jitter, codec, `encoderImplementation`, `qualityLimitationReason`). `getDisplayMedia` với `frameRate: 60`. `contentHint` = `motion` / `detail`. `setParameters`: `maxBitrate`, `maxFramerate`, `degradationPreference`. Thử AV1, VP9, H.264 bằng `setCodecPreferences`. Âm thanh hệ thống, Opus stereo.
- **Review gì:** bitrate không vượt upload thật; không chỉnh SDP bằng tay khi có API chuẩn; huỷ vòng lặp `getStats` khi rời trang.
- **Học sâu:** độ phân giải × fps × bitrate; codec; hardware vs software encode; congestion control.
- **Tự phá:** clumsy giả lập mất 2% gói + trễ thêm 100ms.
- **Xong khi:** ổn định khoảng 1440p60 (hoặc 1080p60), `qualityLimitationReason` phần lớn là `none`, biết encoder chạy bằng card hay CPU.

## Giai đoạn 5: Đóng gói, chỉ bật khi dùng, bảo mật
- **Làm gì:** một lệnh bật / tắt cả Spring Boot, coturn, tunnel (Docker Compose). Trang chia sẻ cần mật khẩu. Link mời có hạn, sống theo phòng (DESIGN #16). ~~Nút dừng khẩn cấp~~ → đã thay bằng preview ở GĐ1 (#21). Keycloak: **Later**, không làm ở đây (D4).
- **Review gì:** secret trong biến môi trường; so token bằng `MessageDigest.isEqual`; rate limiting; không log token; kiểm tra quyền ở backend.
- **Học sâu:** Spring Security cơ bản, BCrypt, profile + biến môi trường, Docker nếu chọn.
- **Tự phá:** mở link mời lần 2; vào trang chia sẻ không mật khẩu; gọi thẳng API bằng Postman; tìm token trong log.
- **Xong khi:** một lệnh bật / tắt; mọi bài tự phá bị chặn.

## Giai đoạn 6: Chịu lỗi khi rớt mạng
- **Làm gì:** theo dõi `connectionState`, hiện trạng thái rõ ràng; ICE restart, không được thì kết nối lại từ đầu; WebSocket tự nối lại với backoff có jitter; server giữ phòng thêm 1 phút.
- **Review gì:** retry có giới hạn; không tạo 2 peer connection cùng lúc; `close()` kết nối cũ.
- **Học sâu:** state machine WebRTC; backoff + jitter; RxJS `retry` hoặc signals.
- **Tự phá:** rút dây mạng 5 giây; tắt Spring Boot khi đang xem (video vẫn chạy); đổi Wi-Fi sang 4G.
- **Xong khi:** tự hồi phục, không cần tải lại trang.

## Giai đoạn 7–8: Nhiều người xem (chưa làm, chỉ để biết đường)
- P2P: mỗi người xem tốn thêm một luồng upload. SFU trên máy nhà không giúp gì (vẫn tốn upload nhà).
- 3–10 người xem: thuê VPS, chạy SFU có sẵn (LiveKit), học simulcast.
- Hàng nghìn người: HLS qua CDN, đổi độ trễ lấy quy mô.
