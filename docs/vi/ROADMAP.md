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

**Voice channel** (design: [VOICE.md](VOICE.md), đã code đủ các giai đoạn trên branch `feature/voice`; còn chờ test thật)
- [ ] Giai đoạn V0: Spike: echo, khử ồn, echo âm thanh hệ thống khi share, độ trễ miệng tới tai. **Đã có trang** (`/spike/voice`); 4 phép đo cần bạn làm (hai máy, nghe bằng tai)
- [ ] Giai đoạn V1a: Đăng nhập (tài khoản trong config, cookie có chữ ký) + khung giao diện kiểu Discord, chưa có âm thanh. **Code xong:** 60 test server pass, đã thử đăng nhập → khung giao diện trên trình duyệt ở port test. Còn: tạo tài khoản thật bằng `scripts/add-user.ps1`, bạn bè đăng nhập qua tunnel
- [ ] Giai đoạn V1b: Voice 1-1 trong khung giao diện: mute/deafen/ngắt kết nối, chọn thiết bị, AEC/NS/AGC, thử mic, viền đang nói. **Code xong, đã thử bằng 2 tab im lặng** (mic giả, chặn đường ra loa): P2P nối được, âm thanh hai chiều, viền đang nói, badge mute, Ngắt kết nối tắt mic. Còn: gọi thật qua internet
- [ ] Giai đoạn V2: Tối đa 5 người: mesh, người mới offer, danh sách thành viên cập nhật trực tiếp, volume từng người, Voice Activity / Push to Talk. **Code xong:** test race sổ thành viên (6 người vào cùng lúc × 50 lần, mỗi cặp đúng một bên offer). Còn: 3–5 người thật, nghe thử PTT và Voice Activity
- [ ] Giai đoạn V3: Voice tự hồi phục: thời gian chờ, vào lại, ICE restart theo cặp, restart server. **Code xong:** restart server giữa cuộc gọi vẫn giữ nguyên peer connection, hai bên tự vào lại; F5 trong thời gian chờ nối lại được. Còn: rút dây mạng / Wi-Fi→4G
- Lỗi chỉ lộ ra khi chạy thật: Voice Activity không bao giờ mở mic (track đo được clone lúc đang tắt) · giao diện cũ sau mỗi lần cập nhật (`index.html` trả 304 vì mọi bản build đều mang ngày 1980; `main` cũng dính) · tab vừa F5 bị người khác bỏ qua (server giờ chuyển đúng cờ `connected` của client)
- [ ] Giai đoạn V4: Go Live giống Discord: ai cũng live được, badge LIVE, tự chọn Watch Stream, nhiều người live, giới hạn người xem. **Code xong:** 96 test server (race giới hạn: 6 người tranh 3 chỗ × 50 lần). Đã thử 2 tab với màn hình giả vẽ bằng canvas: hộp Go Live có preview, người xem nhận 1280×720 @ 30 fps ngay trong trang voice mà kết nối voice vẫn giữ, Dừng stream thì track quay màn hình kết thúc và người xem tự về lưới avatar; luồng khách `/share` → `/view` vẫn chạy sau khi tách code dùng chung. Còn: màn hình thật, số lần encode của card với 3 người xem, upload của bạn bè
- [ ] Giai đoạn V5: Hoàn thiện: tên hiển thị tự sửa, số người mỗi kênh, tiếng báo, phím tắt, stats từng peer, Kick. **Code xong:** 104 test server (file profile: ghi atomic, file hỏng thì lùi về username, nhiều luồng ghi cùng lúc). Đã thử 2 tab: đổi tên hiển thị ở tab này thì tab kia thấy ngay, số người mỗi kênh, admin Kick có bước xác nhận (`voice.admins`). Còn: nghe thử tiếng báo, thử Ctrl+Shift+M / Ctrl+Shift+D trên Chrome thật, panel stats với số liệu mạng thật
- Bổ sung sau lần dùng thật đầu tiên: **giao diện điện thoại** (≤ 700 px: danh sách kênh ↔ trong kênh bằng nút ←, thanh điều khiển ở đáy, bottom sheet, xem stream rộng hết màn hình, ẩn Go Live khi không có `getDisplayMedia`, giữ màn hình sáng khi đang gọi), **menu chỉnh volume từng người** từ sidebar hoặc ô avatar (cả chuột phải; 0–400 %, về 100 %, tắt tiếng riêng mình), `start.bat` mở `/app` (đăng nhập), Go Live dùng `restrictOwnAudio` chống vọng. Đã thử ở khung 375×812 và desktop bằng 2 tab im lặng; còn phải thử trên điện thoại thật
- Giao diện và độ nhẹ: đổi giao diện sang **Tailwind CSS v4** với icon SVG (không dùng Preflight, trang cho khách giữ nguyên), **lazy route** (trang login tải 84 kB thay vì 113 kB nén), **Voice Activity chạy trong AudioWorklet** (mic mở 43 ms sau khi có tiếng, không bị hãm khi tab chạy nền; timer trên main thread 60 → 10,5 lần/giây), JVM gọn hơn (RAM 191 → 154 MB, khởi động 2,3 → 1,5 s). Số liệu ở `measurements.md`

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

---

## Voice channel: giai đoạn V0–V5

Design, protocol và quyết định VD1–VD18: [VOICE.md](VOICE.md). Luật như cũ: kế hoạch 5 dòng trước mỗi giai đoạn, không nhảy giai đoạn.

**Làm trên branch `feature/voice`.** Trong lúc làm voice, share màn hình chạy từ một bản đóng băng của `main` ở `E:\Programming\Projects\screen-share-stable` (xuất bằng `git archive`, có `start.bat` riêng, port 47080 và named tunnel như cũ; xem `STABLE.md` trong đó). Không chạy bản dev trên port 47080 khi bản stable đang chạy; test bản dev trên port khác.

## Giai đoạn V0: Spike trước khi design tiếp
- **Làm gì:** một trang tạm `/spike/voice` (xoá sau V0): `getUserMedia` có công tắc AEC/NS/AGC, thanh đo mic, chỗ hiện số `getStats()` (RTT, `jitterBufferDelay`, `jitterBufferEmittedCount`, `concealedSamples`). Hai tab trên một máy trước, rồi hai máy qua tunnel.
- **Signaling: dùng nguyên protocol Room, không sửa server.** Một tab đóng vai sharer, tab kia là viewer. Sharer thêm transceiver audio `direction: 'sendrecv'` mang mic của mình; viewer gắn mic vào **chính transceiver đó** (`transceiver.sender.replaceTrack(mic)` + `direction = 'sendrecv'`) trước khi trả answer, thế là có âm thanh hai chiều trên một peer connection.
- **Trả lời 4 rủi ro ở VOICE.md §10:**
  - Echo: bật loa ngoài, A đếm 1–10, A có nghe lại tiếng mình không? AEC bật so với tắt. Có/không.
  - Khử ồn: noise floor (dBFS từ `AnalyserNode`) khi chỉ gõ phím và khi quạt chạy, NS bật so với tắt. Ra số dB.
  - Echo âm thanh hệ thống: tab A vừa nghe B vừa share cả màn hình kèm system audio. Thử `restrictOwnAudio: true` và `suppressLocalAudioPlayback: true`, xem `track.getSettings()`, nghe ở B. Có/không + version Chrome.
  - Độ trễ: RTT/2 + `jitterBufferDelay / jitterBufferEmittedCount` + ~50 ms, so với 200 ms.
- **Review gì:** viewer gắn mic vào transceiver sẵn có một cách tường minh; gọi `addTrack` trước `setRemoteDescription` sẽ sinh transceiver thứ hai và phải renegotiate.
- **Học sâu:** constraint của `getUserMedia`, AEC/NS/AGC, Opus, jitter buffer, transceiver và `direction`, autoplay policy của Chrome.
- **Tự phá:** mở loa hết cỡ; gõ phím trong lúc nói; một bên dùng 4G phát Wi-Fi; để tab chạy nền 5 phút.
- **Xong khi:** có 4 dòng trong `measurements.md`, mỗi rủi ro một dòng, có số hoặc có/không rõ ràng, và mỗi kết quả trượt dẫn tới một quyết định (NS không đủ → RNNoise; echo khi dùng loa ngoài → bắt buộc tai nghe + cảnh báo; `restrictOwnAudio` không chạy → V4 dùng share tab hoặc `setSinkId` ra thiết bị khác; trễ > 200 ms → xem lại TURN và jitter buffer).

## Giai đoạn V1a: Đăng nhập + khung giao diện kiểu Discord (chưa có âm thanh)
- **Làm gì:** server: package `auth`: `AccountStore` đọc `voice.users.<tên>=<BCrypt hash>` từ `secrets.properties`, `POST /api/login` (rate limit theo IP, hash giả cho user không tồn tại), `GET /api/me`, `POST /api/logout`, session token có chữ ký HMAC trong cookie HttpOnly/Secure/SameSite=Strict, handshake interceptor cho WebSocket gắn username vào session (khách xem `/view` vẫn vào được). `scripts/add-user.ps1` in ra dòng hash; `start.ps1` cảnh báo khi có tài khoản voice mà chưa đặt `signaling.public-url` (domain named tunnel của bạn). Package `voice`: `servers → channels` từ config, tin `voice-servers` (danh sách tĩnh, chưa có ai). Client: trang `/login`, `authGuard`, khung `/app`: `ServerRail`, `ChannelSidebar`, `VoiceStage` giữ chỗ, `UserPanel` với nút 🎙 / 🎧 / ⚙ (mới chỉ đổi trạng thái), `SettingsDialog` có danh sách thiết bị (`enumerateDevices`) và thanh đo mic, component `Avatar` có chữ cái đầu và màu.
- **Review gì:** kiểm tra BCrypt và so chữ ký token đều constant-time (`MessageDigest.isEqual`); user không tồn tại và sai password trả cùng một lỗi; không bao giờ log password hay token; các cờ của cookie; kiểm tra Origin giờ chống được cross-site WebSocket hijacking; danh tính lấy từ session, không bao giờ từ tin nhắn; tin `voice-*` từ khách → `AUTH_REQUIRED`.
- **Học sâu:** BCrypt và vì sao nó cố tình chậm; stateful session vs stateless signed token (thử cả hai trên giấy: restart thì sao, thu hồi thế nào?); cookie HttpOnly vs localStorage; CSRF và `SameSite`; route guard của Angular; layout bằng CSS grid.
- **Tự phá:** đăng nhập sai password 11 lần; gửi `voice-servers` từ WebSocket thô không có cookie; sửa một ký tự trong cookie; xoá một user khỏi config rồi restart; restart server và kiểm tra vẫn còn đăng nhập; mở app từ origin khác.
- **Xong khi:** bạn và một người bạn đăng nhập được qua tunnel, thấy server và các kênh trong layout kiểu Discord, thử mic được trong setting, và mọi bài tự phá đều bị chặn.

## Giai đoạn V1b: Voice 1-1 trong khung giao diện
- **Làm gì:** server: `VoiceChannel`, `VoiceRegistry` + bản in-memory, `voice-join` / `voice-joined` / `voice-member-joined` / `voice-member-left` / `voice-state` / `voice-leave`, relay giữa thành viên theo username. Client: bấm vào kênh để vào, `VoiceConnectedPanel` (tên kênh, ping, 🖥 Share mở `/share` trong tab mới, 📞 Ngắt kết nối), 🎙 mute, 🎧 deafen, áp dụng thiết bị ngay khi đổi (`replaceTrack`, `setSinkId`), AEC/NS/AGC, viền đang nói trên avatar (mức âm tại máy + `getSynchronizationSources`), lưu setting trong localStorage. Chỉ 2 người.
- **Review gì:** mute dùng `track.enabled` (không renegotiate); đổi thiết bị dùng `replaceTrack` và `stop()` track cũ; Ngắt kết nối thì tắt mic (đèn mic của Chrome tắt) và đóng mọi peer connection; viền đang nói có ngưỡng và thời gian giữ, không bao giờ sáng khi đang mute.
- **Học sâu:** `enumerateDevices` (chỉ có tên thiết bị sau khi cho quyền), `setSinkId`, `replaceTrack`, vì sao mute không nên renegotiate, `AnalyserNode` của Web Audio.
- **Tự phá:** từ chối quyền mic; rút tai nghe giữa cuộc gọi; vào từ hai tab cùng tài khoản; đổi mic trong lúc đang nói.
- **Xong khi:** bạn và một người bạn nói chuyện 30 phút qua internet, mute/deafen/ngắt kết nối và đổi thiết bị đều chạy, viền sáng đúng người, 4 con số của V0 vẫn đúng.

## Giai đoạn V2: Tối đa 5 người + input mode
- **Làm gì:** full mesh: người mới gửi offer cho mọi thành viên trong snapshot `voice-joined`, người cũ trả answer. Map `PeerLink` theo từng thành viên, `gen` theo cặp. Danh sách thành viên ở sidebar cập nhật trực tiếp (đẩy `voice-servers` mỗi khi thay đổi). Volume từng người (dùng lại chuỗi gain → compressor → limiter). `max-members`. **Input mode giống Discord** (VD15): `InputModeController`; Voice Activity có "tự động xác định độ nhạy" + thanh trượt chỉnh tay đè lên thanh đo trực tiếp, giữ thêm ~300 ms; công tắc **Push to Talk** có gán phím và độ trễ khi nhả.
- **Review gì:** snapshot trả về khi join và tin broadcast `voice-member-joined` phải ra từ **cùng một bước atomic** (nếu không, hai người vào cùng lúc có thể cùng chờ, hoặc cùng offer); đóng peer connection khi nhận `voice-member-left`; không bao giờ có 2 peer connection cho một thành viên; mức âm lượng không bao giờ gửi qua server. Input mode: PTT tự nhả khi `blur`/`visibilitychange`; bỏ qua PTT khi đang gõ trong ô nhập liệu; mute và deafen luôn thắng PTT và Voice Activity; viền đang nói đi theo cái thật sự được truyền.
- **Học sâu:** mesh vs SFU, n² kết nối, glare và pattern "perfect negotiation" (và vì sao ở đây không cần), Đọc/Ghi: cái gì qua server, cái gì ở lại máy. Noise gate, hang time, vì sao trình duyệt không có phím tắt toàn hệ thống.
- **Tự phá:** 5 tab vào cùng lúc (test race như GĐ2, chạy 20 lần: mỗi cặp phải nối đúng một lần); người thứ 7 → `CHANNEL_FULL`; một người dùng 4G phát Wi-Fi. Giữ phím PTT rồi Alt+Tab sang cửa sổ khác, sau đó mới nhả; nói thì thầm khi bật Voice Activity; gõ phím nhanh khi bật Voice Activity.
- **Xong khi:** 4–5 người nói chuyện, mọi cặp đều nối, danh sách thành viên giống nhau ở mọi máy, PTT và Voice Activity chạy giống Discord, và bạn giải thích được vì sao người mới gửi offer.

## Giai đoạn V3: Voice tự hồi phục
- **Làm gì:** thời gian chờ thành viên 20 s; vào lại với `connected: true` giữ các peer connection còn chạy; ICE restart theo cặp do người offer ban đầu làm, không được thì offer lại từ đầu; WebSocket tự nối lại với backoff + jitter (dùng lại GĐ6); "Bấm để vào lại" sau khi F5.
- **Review gì:** retry có giới hạn; cặp được dựng lại có `gen` mới và cặp cũ được `close()`; timer chờ và thành viên quay lại không race nhau (chỉ xoá nếu vẫn đúng session đó).
- **Học sâu:** cùng state machine với GĐ6, giờ là N peer thay vì một.
- **Tự phá:** tắt Spring Boot giữa cuộc gọi (vẫn nói chuyện được, danh sách phải quay lại); rút mạng một người 5 giây; chuyển một người từ Wi-Fi sang 4G.
- **Xong khi:** mọi trường hợp tự hồi phục, không ai phải F5, và người khác không nhận ra một người vừa chập mạng.

## Giai đoạn V4: Go Live giống Discord
- **Đo trước (VOICE.md §10 rủi ro 6–7):** card của bạn chạy được bao nhiêu lần encode 1440p60 / 1080p60 cùng lúc qua Chrome (3 người xem thử, nhìn `qualityLimitationReason` và fps), và upload của từng người bạn.
- **Làm gì:** server: `streams` theo channel, `voice-stream-start` / `-stop` / `-watch` / `-unwatch` / `-watcher-joined` / `-watcher-left` / `-ended`, giới hạn người xem atomic (`voice.max-stream-watchers`), `live`/`watchers` trong `voice-servers`. Client: tách phần thu màn hình + chất lượng + preview + stats của trang Share ra thành code dùng chung; `GoLiveDialog`; `StreamService` với mỗi người xem một peer connection chỉ gửi (`data.pc = stream:<streamer>`); `StreamTile` có badge LIVE, 👁 số người xem và **Watch Stream**; `StreamView` với `LivePlayer` (fullscreen, volume stream riêng, stats) và **Stop Watching**; điều khiển cho người stream (tên người xem, đổi chất lượng, Stop Streaming). Nhiều người live cùng lúc; mỗi người chỉ xem một stream. Áp dụng cách chống echo âm thanh hệ thống đã chọn ở V0. `/share` và `/view` giữ nguyên cho khách.
- **Review gì:** người stream luôn offer (D8); tin signaling được chuyển theo `data.pc` và không bao giờ tới kết nối voice; kiểm tra giới hạn + thêm người xem là atomic; rời channel thì kết thúc stream của mình và dừng xem; dừng stream thì `stop()` các track thu màn hình (thanh "đang chia sẻ" của Chrome biến mất); code share sau khi tách vẫn qua các bài tự phá cũ của `/share`.
- **Học sâu:** loose coupling giữa các tính năng (voice và stream cần biết gì về nhau), encoder là giới hạn thật của P2P, tự chọn xem (opt-in fan-out) vs đẩy cho tất cả, khi nào SFU + simulcast mới đáng làm.
- **Tự phá:** bật tắt stream liên tục trong lúc nói chuyện (voice không được đứt); người xem thứ 4 → "Stream đã đầy"; người stream đóng tab giữa chừng; hai người cùng live và một người xem chuyển qua lại giữa hai stream; một người xem rời channel trong lúc đang xem; đổi chất lượng khi có 3 người đang xem.
- **Xong khi:** bạn và bạn bè vừa nói chuyện vừa xem màn hình của nhau trên một trang giống Discord, chất lượng hơn Discord free, không ai phải mở `/share`.

## Giai đoạn V5: Hoàn thiện
- **Làm gì:** **tên hiển thị tự sửa** (VD18): `PUT /api/me/display-name`, lưu trong `data/profiles.json` bằng cách ghi atomic (file tạm + rename), hiện ở mọi nơi, rê chuột thấy username; số người mỗi channel; tiếng báo vào/ra; phím tắt mute/deafen (khi tab đang focus); panel stats từng peer; Kick cho voice.
- **Review gì:** tên hiển thị được validate ở server (1–32 ký tự, không ký tự điều khiển), chỉ hiển thị qua interpolation; các lần ghi file JSON đồng thời phải được xếp hàng; file hỏng thì quay về dùng username.
- **Học sâu:** lần ghi dữ liệu bền vững đầu tiên của app: rename atomic, vì sao "ghi rồi rename" sống được qua mất điện, vì sao đây là bước cuối trước khi cần database thật.
- **Xong khi:** bạn bè dùng nó thay Discord trọn một buổi tối.

## Sau này: text chat
Phác thảo ở [VOICE.md §12](VOICE.md#12-sau-này-text-chat-chỉ-phác-thảo): database đầu tiên (tài khoản chuyển vào đó), lịch sử qua REST. Chỉ bắt đầu sau V3, có giai đoạn design riêng.
