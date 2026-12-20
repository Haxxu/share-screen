# Design: Screen Share 1440p60

> 🇬🇧 [English](../DESIGN.md) · 🇻🇳 **Tiếng Việt**

Trạng thái: **high-level design MVP v1 đã xong** (mục 3–7). Còn chờ: xác nhận đơn vị download của người xem (#1), spike âm thanh ở GĐ1.

Ký hiệu: `→` câu trả lời của bạn · 💬 góp ý của mentor · ❓ còn phải trả lời · ⚠️ rủi ro cần kiểm chứng

---

## 0. Scope: chốt cái này trước khi vẽ sơ đồ

Sau khi trả lời, requirements đã đổi từ "1 người bạn xem" thành **"Discord mini"**: tối đa 10 người xem, nhiều người cùng share, đăng nhập Keycloak, database, chat, Docker, xem trên Android.
Mỗi thứ đều hợp lý, nhưng làm **tất cả cùng lúc** chính là over-engineering mà bạn lo từ đầu. Đề xuất chia theo phiên bản:

| | MVP (GĐ1–4) | V2 (GĐ5–6) | Later (chỉ khi có nỗi đau thật) |
|---|---|---|---|
| Người xem | **1**, P2P (`maxViewers` là config) | 1–3 (đo encoder ở GĐ4) | 4–10 → SFU (LiveKit) |
| Người share | 1 | 1 | Nhiều người + switch view |
| Truy cập | Mã phòng ngẫu nhiên | + mật khẩu phòng / link mời | Đăng nhập (Keycloak?) |
| Lưu trữ | Không DB, log ra file | Không DB | DB khi có user/chat |
| Hồi phục | F5 | Tự hồi phục (GĐ6) | |
| Mạng | LAN/localhost → Internet + STUN | + TURN (coturn) | |
| Đóng gói | Chạy tay | Docker Compose | |
| Thiết bị xem | Chrome Windows | + Chrome Android | |

📌 **Cập nhật 2026-12-20:** tính năng tiếp theo là **voice channel** (2–5 người, đăng nhập username/password với tài khoản trong config, giao diện kiểu Discord, mute/deafen, chọn thiết bị, khử ồn), design ở [VOICE.md](VOICE.md). Share màn hình theo tài liệu này không đổi; "Go Live" từ voice channel (GĐ V4) dùng lại luồng Room. D4 ("không có tài khoản") vẫn đúng cho khách xem share màn hình; voice thêm tài khoản trong file config (VD10). Chat làm sau voice ([VOICE.md §12](VOICE.md#12-sau-này-text-chat-chỉ-phác-thảo)).

❓ **Bạn chốt bảng này** (sửa ô nào không đồng ý). Sơ đồ high-level sẽ vẽ cho cột **MVP**, rồi chỉ ra chỗ mở rộng sang V2/Later.

---

## 1. Functional requirements

- Người chia sẻ có thể share màn hình từng window app, từng screen, có thể cách ly được âm thanh nếu share window app
- Người xem có thể tự động điều chỉnh chất lượng, mượt

💬 Thiếu các hành động cơ bản. Đề xuất bổ sung:
- Người chia sẻ có thể: tạo phòng và nhận mã/link · **xem preview** trước khi bắt đầu (từ #21) · bắt đầu / dừng share · xem panel số liệu.
- Người xem có thể: vào phòng bằng mã/link · thấy trạng thái "đang chờ người share" (từ #12) · xem video + nghe âm thanh · fullscreen.
- 💬 "Người xem tự điều chỉnh chất lượng" thực ra là **phía gửi** (WebRTC congestion control tự hạ bitrate). Người xem không chọn 1080p/1440p như YouTube, trừ khi có SFU + simulcast (Later).

⚠️ **Âm thanh theo từng window app**: Chrome trên Windows cho share **âm thanh hệ thống** khi share cả màn hình, nhưng tách âm thanh **riêng một app** thì không chắc được hỗ trợ. Rủi ro lớn hơn: âm thanh hệ thống sẽ bao gồm **giọng bạn của bạn phát ra từ Discord** → họ nghe lại giọng chính mình (echo). Mic của bạn thì không lọt vào (mic là input, không phải output), đúng như bạn muốn.
✅ **Kết quả thật (sau GĐ6):** có echo khi share âm thanh hệ thống (bạn bè nghe lại giọng mình từ Discord). App không tách được tiếng Discord khỏi luồng đã trộn, nên trang Share giờ **hiện nguồn âm thanh** (tab hay toàn hệ thống, kiểm tra lại mỗi giây vì có thể đổi nguồn giữa chừng) kèm cảnh báo, và có **nút bật/tắt gửi âm thanh** (`track.enabled`, tác dụng ngay, không cần kết nối lại). Cách tránh ngoài app: share một tab, hoặc chọn Output Device của Discord khác thiết bị mặc định.
✅ **Âm thanh của riêng cửa sổ (Chrome 141+):** app xin `windowAudio: "window"`, nên khi chọn **cửa sổ** Chrome có thể đề nghị **chỉ âm thanh của cửa sổ đó** thay vì cả hệ thống. Đây chỉ là gợi ý (Chrome có thể bỏ qua trên một số nền tảng), nên trang Share vẫn kiểm tra nguồn thật: cửa sổ có track âm thanh không mang tên "System" thì coi là âm thanh cửa sổ. Share tab không hợp để xem video: khi tab đang bị capture, Chrome giữ fullscreen bên trong tab, YouTube không phủ kín màn hình người share được. Kết quả trên Windows: Chrome chỉ đề nghị âm thanh hệ thống, nên `windowAudio` chưa giúp được.

✅ **Âm lượng phía người xem:** phím âm lượng của điện thoại chỉnh chung cả Discord lẫn video, nên player luôn hiện thanh âm lượng riêng (0–400 %). Trên 100 % thì âm thanh đi qua Web Audio: `GainNode` → compressor nhẹ (4:1, -24 dB) → limiter (20:1, -1 dB). Đo offline: nguồn to ở 400 % nếu không xử lý thì đỉnh 4.75, 34 nghìn mẫu bị rè; qua chuỗi này đỉnh 0.96, 0 mẫu rè; nguồn nhỏ to lên khoảng 3.5 lần, không rè. Nguồn vốn đã to thì không thể to hơn mức tối đa, chỉ sạch hơn; `<video>` vẫn gắn stream nhưng tắt tiếng, vì Chrome chỉ đưa stream WebRTC vào Web Audio khi có media element đang "tiêu thụ" nó.

✅ **To hơn mà vẫn sạch (đo offline, 3 mức nguồn):** chuỗi xử lý là gain → compressor (8:1, -36 dB) → make-up ×2 → limiter (-1 dB). So với bản compressor 4:1 trước đó, nguồn nhỏ to hơn khoảng 30 % (RMS 0.211 → 0.275), nguồn to hết hẳn rè (130 → 0 mẫu). Phía gửi cũng nâng bitrate Opus từ ~32 kbps (mặc định cho giọng nói) lên 128 kbps bằng `setParameters`.
→ Cần một **spike** (thử nhanh) ở GĐ1 để kiểm chứng. Cách lách nếu cần: cho Discord phát ra một thiết bị âm thanh khác.

**Out of scope (MVP):** recording · chat text · người xem chọn độ phân giải · share từ điện thoại · đăng nhập tài khoản (cho share màn hình; voice có tài khoản trong file config, xem [VOICE.md](VOICE.md) VD10) · …(bạn thêm)

---

## 2. Non-functional requirements theo 8 chữ Đ

### Đo
**#1 Upload / download?**
→ Upload 423 Mbps, download 449 Mbps, latency 34.8 ms, jitter 10.9 ms. Download của bạn tôi khoảng "8 MB". Muốn 1440p/1080p, 30 hoặc 60fps.
💬 ⚠️ **Câu quan trọng nhất của cả file**: "8 MB" là **8 MB/s (≈ 64 Mbps)** hay **8 Mbps**?
- 64 Mbps → thoải mái 1440p60.
- 8 Mbps → **nút cổ chai là download của người xem**, không phải upload của bạn. 1440p60 không khả thi, mục tiêu thực tế là 1080p30 ~4–6 Mbps.
Nhờ bạn ấy đo lại bằng `speed.cloudflare.com` và chụp màn hình.

**#2 Bitrate tối đa bao nhiêu % upload?**
→ ?
💬 Quy tắc: ≤ 60–70% của **đoạn hẹp nhất trên đường đi** = min(upload của bạn, download người xem). Không dùng 100% vì sẽ gây bufferbloat (queue đầy → latency tăng vọt) và cần chừa chỗ cho audio + RTCP + việc khác trong nhà. ❓ Tính lại sau khi có số #1.

**#3 Latency glass-to-glass?**
→ Discord cũng trễ 300–500 ms, trễ tí cũng được.
💬 Chốt mục tiêu **< 500 ms** → vẫn là **WebRTC**. HLS trễ 2–10 giây, không hợp.

**#4 Mạng yếu: giữ fps hay độ nét?**
→ Giữ độ nét (có thể giảm fps).
💬 Map sang `degradationPreference: "maintain-resolution"` + `contentHint: "detail"`. Lưu ý mâu thuẫn nhẹ với mục tiêu 60fps khi chơi game: game chuyển động nhanh thường hợp `motion`. Có thể cho chọn chế độ "Game / Code" → giữ lại, làm ở GĐ4.

**#5 Âm thanh?**
→ Cần âm thanh hệ thống; nói chuyện qua Discord, share qua app này, không lẫn mic.
💬 Đúng hướng, nhưng xem ⚠️ echo ở mục 1.

**#6 Đo bằng gì, số nào là "đạt"?**
→ ?
💬 Đề xuất tiêu chí "đạt" (đo bằng `getStats()` phía người xem):
- fps nhận ≥ 55 (khi đặt 60) hoặc ≥ 28 (khi đặt 30)
- `qualityLimitationReason` = `none` phần lớn thời gian
- packet loss < 1%, jitter < 30 ms
- độ phân giải giữ đúng mục tiêu ≥ 95% thời gian

### Đọc
**#7 Mấy người đọc?**
→ 1 người ghi, 1 người đọc (có thể 2–3).

**#8 Signaling server lưu gì?**
→ Mentor quyết định, miễn sau này dễ scale, không phải sửa nhiều.
✅ **Chốt: in-memory, đặt sau một interface.**
```
Room {
  code            // SecureRandom, ~128 bit, base32/base64url (~22 ký tự): không đoán được
  sharer          // WebSocket session của người share (null = chưa có)
  viewers         // Map<viewerId, session>; MVP tối đa 1
  state           // WAITING (chờ share) | LIVE
  createdAt, lastActivityAt   // để dọn phòng bỏ hoang
}
RoomRegistry (interface) ← InMemoryRoomRegistry (ConcurrentHashMap<code, Room>)
```
- **Đọc/ghi**: ghi khi create/join/leave/start/stop (hiếm). Đọc mỗi lần chuyển tiếp tin (thường xuyên hơn) → read > write, nhưng cả hai đều rất nhỏ.
- **Vì sao không DB:** state của phòng **gắn với các WebSocket connection đang sống**. Server restart thì mọi WebSocket đều đứt, nên dù có lưu phòng vào DB thì cũng không khôi phục được kết nối. Lưu vào DB không chỉ thừa mà còn **sai về mặt ngữ nghĩa** (dữ liệu cũ trỏ tới session đã chết).
- **Scale sau này:** khi chạy ≥ 2 instance, vấn đề thật **không phải chỗ lưu** mà là **định tuyến tin**: sharer nối vào instance A, viewer nối vào instance B, làm sao A gửi được tin cho B? Lúc đó mới tính Redis pub/sub hoặc sticky session. Code chỉ cần đổi phần implement của `RoomRegistry` và lớp gửi tin. Chưa làm bây giờ.

**#9 Có lưu gì sau khi tắt?**
→ Không lưu recording, cao nhất là log phiên stream (thời gian, chất lượng, bao lâu).
💬 Log phiên → **ghi ra file log** (hoặc 1 file JSON mỗi phiên) là đủ. Chưa cần DB.

### Đợi
**#10 Mở link tới lúc thấy hình bao lâu?**
→ ?
💬 Đề xuất: **< 3 giây** trên mạng thường, < 5 giây nếu phải đi TURN.

**#11 Cái gì phải sync?**
→ Stream cần real-time (có thể delay tí vẫn được).
💬 Đủ rồi: media + signaling là sync. Log/thống kê là async → **không cần queue** (Kafka, RabbitMQ… là over-engineering ở đây).

**#12 Người xem vào trước khi share?**
→ Khi tôi share thì mới hiện màn hình để xem.
💬 Chốt: người xem vào phòng → thấy "Đang chờ người share" → tự hiện hình khi bạn bấm Share. Nghĩa là **phòng tồn tại độc lập với stream**, đây là một quyết định về lifecycle.

### Đúp
**#13 Mở 2 tab / F5?**
→ Mở tab mới thì tab cũ bị chặn/pause. Nhưng chuyển sang tab khác (không phải tab app) thì vẫn phát bình thường.
💬 Chốt quy tắc: **"session mới thắng"**. Cùng người xem kết nối lại thì server đóng session cũ. Vấn đề: server cần biết "cùng một người" → cần một `viewerId` lưu ở trình duyệt (localStorage). Ghi nhận cho mục 5.

**#14 Bấm Share 2 lần?**
→ Chỉ 1 phòng.
💬 Và chỉ **1 `RTCPeerConnection` cho mỗi viewer**. Bấm lần 2 khi đang share = đổi màn hình (`replaceTrack`), không tạo kết nối mới.

**#15 Tin đến lặp / sai thứ tự?**
→ ?
💬 Gợi ý: điều gì xảy ra nếu ICE candidate đến **trước** answer? (Thử ở GĐ1 sẽ thấy lỗi.) Quay lại câu này sau GĐ1.

**#16 Link mời dùng lần 2?**
→ Rớt mạng có thể tắt stream và tôi share lại.
💬 Câu trả lời đang nói về rớt mạng. Câu hỏi thật: link có **dùng lại được** không? Với scope MVP: link dùng được **suốt khi phòng còn sống**, tắt phòng thì link chết. Đơn giản, đủ an toàn cho bạn bè.

### Đổ
**#17 Rớt mạng 5 giây?**
→ Hồi phục và tiếp tục trực tiếp.
💬 → Giữ GĐ6, nhưng xếp vào **V2**. MVP chấp nhận F5.

**#18 Signaling server chết giữa chừng?**
→ Chưa biết đây là gì, mentor quyết định.
✅ **Chốt: Spring Boot chỉ nằm trên control plane, KHÔNG nằm trên media plane.**
- **Control plane (signaling):** các tin "tôi là ai, vào phòng nào, kết nối với nhau bằng cách nào" (offer/answer/ICE). Vài KB, chỉ lúc bắt đầu kết nối. Đi qua Spring Boot bằng WebSocket.
- **Media plane:** video + audio, khoảng 15 Mbps liên tục. Đi **thẳng P2P** giữa 2 trình duyệt bằng UDP, không qua server.
- Ví dụ đời thường: Spring Boot là **người mai mối** đưa số điện thoại cho hai bên. Hai bên đã gọi được cho nhau thì người mai mối có ngủ quên, cuộc gọi vẫn tiếp tục.
- **Hệ quả:** server chết thì **video đang chạy vẫn tiếp tục**, nhưng người mới không vào được và không kết nối lại được khi rớt mạng. Chấp nhận được cho MVP.
- **Tự phá (GĐ2):** đang xem thì tắt Spring Boot, xác nhận video vẫn chạy.

**#19 Không xuyên được NAT?**
→ ?
💬 Vì có người xem dùng **Android, có thể qua 4G** (mạng di động hay dùng CGNAT/symmetric NAT) → khả năng cao **cần TURN**. Đề xuất: MVP thử với STUN trước, đo xem có kết nối được không (đúng tinh thần "Đo"), không được mới thêm coturn.

**#20 Máy sleep / crash / đóng tab share?**
→ Tắt màn hình stream, người xem quay lại phòng bình thường.
💬 Khớp với #12: stream chết, phòng vẫn sống, người xem về trạng thái "Đang chờ".

**#21 Share nhầm thông tin nhạy cảm?**
→ Nút tắt stream bình thường, không làm phức tạp. Nên có **preview** trước khi stream.
💬 Quyết định tốt, đúng chữ Đơn giản. Preview chống lỗi ngay từ gốc, tốt hơn nút khẩn cấp.

### Đông
**#22 Tối đa trong 1 năm?**
→ 10 người.

**#23 10 viewer P2P: cái gì hỏng trước?**
→ 10 người xem còn xa, trước mắt chỉ 1 người xem.
✅ **Chốt: MVP = 1 viewer.** Giới hạn `maxViewers` là **config** (không hard-code), để thử 2–3 viewer ở GĐ4 mà không phải sửa code.
💬 Gợi ý tính: 10 × 15 Mbps = 150 Mbps < 423 → **mạng chịu được**. Nhưng trong P2P, Chrome tạo **1 encoder riêng cho mỗi peer connection** → 10 lần encode 1440p60 cùng lúc. Card và CPU của bạn chịu được mấy luồng? ❓ Không cần đoán, ghi vào danh sách "đo ở GĐ4: thử 2–3 tab xem, theo dõi GPU/CPU".
→ Đây là lý do ranh giới **3 người** trong bảng scope.

**#24 Nhiều người cùng share?**
→ Được, người xem switch view qua lại trong phòng.
💬 Chuyển sang **Later**. Mỗi người share lại cần upload + encoder riêng × số viewer, và người xem phải chọn stream. Làm cho đúng thì nên đi cùng SFU.

### Đúng
**#25 2 người join cùng lúc?**
→ Có thể nhiều người join chứ.
💬 Câu hỏi đổi thành: **giới hạn N viewer** (MVP N=3). Người thứ N+1 và người thứ N join **cùng một mili-giây** → phải chặn đúng ngay (strong consistency trong 1 process) → check-and-add phải **atomic** (`ConcurrentHashMap.compute`). Bài này sẽ gặp lại ở GĐ2.

**#26 Mất vài frame?**
→ Không sao, không cần gửi lại.
💬 Đúng. WebRTC vẫn có NACK/retransmit *có chọn lọc* khi kịp, nhưng nguyên tắc là "trễ thì bỏ" → UDP.

**#27 Panel số liệu?**
→ Trễ tí cũng được. 💬 → `getStats()` mỗi 1 giây.

**#28 Kiểm tra token / mật khẩu?**
→ Có đăng nhập càng tốt (dùng Keycloak sẵn được không?).
💬 Keycloak là một server riêng (cần DB riêng, cấu hình realm, client, OIDC flow). Với vài người bạn thì đây là **over-engineering rõ nhất** trong file. Theo nguyên tắc "chỉ thêm khi có nỗi đau thật":
- MVP: mã phòng `SecureRandom` đủ dài (không đoán được).
- V2: thêm mật khẩu phòng (BCrypt) hoặc link mời có hạn.
- Later: khi có tài khoản, chat, lịch sử → lúc đó cân nhắc Keycloak (rất hợp nếu muốn **học** OIDC).
Bất kể chọn gì: **kiểm tra ở backend**.

### Đơn giản
**#29 Database?**
→ Cần thì làm. Có đăng nhập chắc cần. Sau này mở rộng chat như Discord thì nên dùng DB nào?
💬 MVP **không cần DB** (xem #8, #9). Khi có chat: **PostgreSQL** là lựa chọn mặc định hợp lý (bạn quen Java/Spring Data JPA, chat cho nhóm nhỏ không cần Cassandra/Mongo). Quyết định này để dành cho Later.

**#30 Bảo mật mức nào?**
→ Keycloak, mã share phòng hoặc join phòng.
💬 Xem #28. Đề xuất mã phòng cho MVP.

**#31 Docker?**
→ Có Docker cũng ok.
💬 Giữ cho **V2**, khi đã có ≥ 2 process (Spring Boot + coturn + cloudflared). MVP chỉ có 1 file jar, Docker chưa giúp gì.

**#32 Thiết bị người xem?**
→ Có lúc dùng điện thoại Android, có lúc dùng máy tính Windows.
💬 Chrome Android xem WebRTC tốt. Ảnh hưởng: codec (H.264/VP9 an toàn hơn AV1 trên điện thoại), mạng 4G (→ TURN, #19), màn hình nhỏ (1440p hơi thừa). Thêm vào test matrix V2.

**#33 Server ở nhà hay VPS?**
→ Đặt ở nhà được (VPS giá sao, có mắc hơn Nitro 220k/70k không).
💬 Signaling server gần như không tốn tài nguyên, và video không đi qua nó → **đặt ở nhà + Cloudflare Tunnel** là đủ, 0 đồng. VPS chỉ cần khi có **SFU hoặc TURN cho nhiều người** (Later). Lúc đó mới so giá với Nitro. Bài toán chi phí đúng kiểu system design: trả tiền cho nỗi đau thật, không trả trước.

---

## 3. Back-of-envelope

**Giả định:** download người xem "8 MB" = **8 MB/s ≈ 64 Mbps** (⚠️ xác nhận lại bằng speed test, đơn vị Mbps).

| Mục | Tính | Kết quả |
|---|---|---|
| Pixel rate | 2560×1440×60 / 1920×1080×60 / 1920×1080×30 | 221M / 124M / 62M pixel/s |
| Bitrate ước lượng | ≈ 0.05–0.09 bit/pixel (nội dung màn hình/game) | 1440p60 **12–20** · 1080p60 8–12 · 1080p30 4–6 Mbps |
| Audio | Opus stereo | ~0.128 Mbps (không đáng kể) |
| Đoạn hẹp nhất | min(upload 423, download người xem 64) | **64 Mbps** (phía người xem) |
| Budget video | 64 × 65% | **~40 Mbps** → 1440p60 với `maxBitrate` **20 Mbps** là an toàn |
| Nếu thật ra là 8 Mbps | 8 × 65% | ~5 Mbps → chỉ **1080p30** |
| Upload của bạn | 20 / 423 | ~5%, upload **không** phải nút cổ chai |
| Signaling | vài chục tin × vài KB mỗi phiên | < 100 KB/phiên, QPS ≈ 0 |
| RAM cho phòng | ~1 KB × vài phòng | Không đáng kể |

**Kết luận:** nút cổ chai dự kiến là **download người xem** và **encoder** (xác nhận ở GĐ4), không phải server, không phải upload.

---

## 4. High-level diagram (MVP)

```mermaid
flowchart LR
    subgraph HOME["🏠 Máy của tôi (Windows)"]
        direction TB
        S["Chrome: trang Share (Angular)<br/>getDisplayMedia · preview<br/>RTCPeerConnection · getStats panel"]
        B["Spring Boot :47080<br/>• phục vụ file Angular (static)<br/>• WebSocket /ws (signaling)<br/>• RoomRegistry (in-memory)"]
        T["cloudflared<br/>(Cloudflare Tunnel)"]
        S -- "WS localhost<br/>(control plane)" --> B
        T -- "HTTP / WS" --> B
    end

    CF["☁️ Cloudflare<br/>https://xxx.trycloudflare.com"]
    STUN["STUN công cộng<br/>stun.l.google.com:19302"]
    TURN["coturn (TURN)<br/>V2: chỉ khi P2P fail"]

    subgraph FRIEND["🏠 Nhà bạn"]
        V["Chrome: trang View (Angular)<br/>video element · trạng thái phòng"]
    end

    T <-. "tunnel outbound" .-> CF
    V -- "HTTPS tải trang<br/>WSS signaling (control plane)" --> CF
    S -. "hỏi IP public" .-> STUN
    V -. "hỏi IP public" .-> STUN
    S == "🎬 MEDIA PLANE: video + audio ~20 Mbps<br/>SRTP over UDP, P2P trực tiếp" ==> V
    S -.-> TURN
    TURN -.-> V
```

**Cách đọc sơ đồ:**
- **Nét đậm `==>`**: dữ liệu nặng (video), đi thẳng P2P, **không qua** Spring Boot, cũng không qua Cloudflare.
- **Nét thường**: control plane. Nhẹ, chỉ dùng lúc kết nối.
- **Nét đứt**: phụ trợ (STUN chỉ dùng để "soi gương" xem IP public của mình là gì) hoặc để dành cho V2 (TURN).
- Sharer nối Spring Boot qua **localhost** (cùng máy, `getDisplayMedia` chạy được trên localhost). Chỉ người xem cần đi qua tunnel HTTPS.

**Mỗi giai đoạn bật thêm khối nào:**

| GĐ | Khối có mặt |
|---|---|
| 1 | Chỉ 2 tab Chrome trên máy bạn, copy/paste SDP thay cho Spring Boot |
| 2 | + Spring Boot (signaling, phục vụ Angular), vẫn localhost |
| 3 | + Cloudflare Tunnel + STUN → người xem ở nhà khác |
| 4 | Tinh chỉnh media plane (codec, bitrate, 1440p60) + getStats panel |
| V2 | + TURN, mật khẩu, tự hồi phục, Docker Compose |

### Luồng kết nối (sequence)

```mermaid
sequenceDiagram
    autonumber
    participant S as Sharer (Chrome)
    participant B as Spring Boot (signaling)
    participant V as Viewer (Chrome)

    S->>B: create-room
    B-->>S: room-created {code}
    Note over S: Gửi link /view/{code} cho bạn (qua Discord)
    V->>B: join-room {code, viewerId}
    B-->>V: joined {state: WAITING}
    B-->>S: viewer-joined {viewerId}
    Note over S: getDisplayMedia → preview → bấm Start
    S->>B: offer {to: viewerId, sdp}
    B->>V: offer
    V->>B: answer {sdp}
    B->>S: answer
    par Trickle ICE (cả hai chiều)
        S->>B: ice-candidate
        B->>V: ice-candidate
    and
        V->>B: ice-candidate
        B->>S: ice-candidate
    end
    S==>>V: 🎬 Video + audio (SRTP/UDP, P2P, không qua B)
    Note over B: Từ đây B có chết, video vẫn chạy (#18)
    S->>B: stream-stopped
    B->>V: stream-stopped → về trạng thái WAITING (#20)
```

**Quy tắc:** người **share luôn tạo offer** (vì họ là bên có track video). Viewer vào lúc đang LIVE thì sharer tạo offer ngay. Viewer vào lúc WAITING thì sharer tạo offer khi bấm Start.

---

## 5. API / protocol (đã chốt ở GĐ2, code: `SignalingHandler.java`, `signaling.service.ts`)

**HTTP:** chỉ phục vụ file tĩnh Angular (`/`, `/share`, `/view`, `/view/{code}` → `index.html`). Chưa có REST API.

**WebSocket `/ws`:** mọi tin là JSON `{ "type": "...", ... }`, tối đa **64 KB** (vượt → đóng 1009). Origin phải nằm trong `signaling.allowed-origins` (sai → 403).

| type | Chiều | Payload | Ghi chú |
|---|---|---|---|
| `create-room` | S → B | – | Gửi 2 lần → trả lại cùng phòng (idempotent) |
| `room-created` | B → S | `code` | 22 ký tự base64url, 128 bit |
| `join-room` | V → B | `code`, `viewerId` | `viewerId` lưu ở localStorage (#13) |
| `joined` | B → V | `state` (WAITING/LIVE) | |
| `viewer-joined` / `viewer-left` | B → S | `viewerId` | |
| `offer` / `answer` / `ice-candidate` | S → B: `to`, `data` · V → B: `data` | B → nhận: `from`, `data` | B chỉ chuyển tiếp, không đọc SDP. Viewer chỉ gửi được cho sharer |
| `stream-started` / `stream-stopped` | S → B → V | – | Chỉ sharer được gửi |
| `room-closed` | B → V | – | Sharer đóng WebSocket |
| `error` | B → * | `code`, `message` | `ROOM_NOT_FOUND`, `ROOM_FULL`, `BAD_JSON`, `BAD_MESSAGE`, `UNKNOWN_TYPE`, `BAD_ROLE`, `NOT_IN_ROOM`, `NO_TARGET`, `TOO_LARGE` |

**Mã đóng WebSocket:** `4001 replaced` = tab này bị tab mới của cùng `viewerId` thay thế → viewer tự đóng video. `4003 too many attempts` = sai mật khẩu Share 3 lần trên 1 kết nối. `4004 kicked` = người share đã mời người xem ra (không tự nối lại). `4005 idle timeout` = 70 s không có tin nào (kể cả ping), server trả slot (client nối lại bình thường).

**Mật khẩu người xem + Mời ra (sau GĐ6):** một mật khẩu chung (`share-password`) cho cả tạo phòng lẫn vào xem; `join-room` có thêm `password`, kiểm tra TRƯỚC khi chiếm slot. Sai 10 lần/phút **cùng một IP** (lấy từ header `CF-Connecting-IP` của Cloudflare) thì khoá IP đó 5 phút; IP khác không bị ảnh hưởng, nên bot đoán mò không khoá được bạn bè. Tin mới `kick-viewer` {`viewerId`} (chỉ sharer). Server quét mỗi 20 s, đóng kết nối im lặng quá 70 s, để kết nối chết của điện thoại không giữ slot. Các lần bị `ROOM_FULL` được ghi log với IP đã che bớt.

**Người xem dùng điện thoại (sau GĐ6):** bạn bè gặp thật "tab tự đóng" khi xem trên Android: giải mã 1440p VP8 bằng CPU, màn hình tắt, chuyển sang app Discord → Android giết tab. Sửa: giữ màn hình sáng (Wake Lock) khi đang xem; nút Picture-in-Picture; `join-room` gửi thêm `mobile`, trang Share gắn nhãn 📱 và có nút một chạm "1080p + H264" (H264 giải mã phần cứng trên gần như mọi điện thoại).

**Mật khẩu Share (GĐ5):** `create-room` có thêm field `password` khi server bật `signaling.share-password`. Lỗi: `AUTH_REQUIRED`, `AUTH_FAILED`, `AUTH_LOCKED`. Viewer không cần mật khẩu.

**Tự hồi phục (GĐ6):**
- `room-created` có thêm `ownerToken` (128 bit, chỉ sharer biết) và `resumed`.
- `resume-room` {`code`, `ownerToken`, `password`?}: sharer lấy lại phòng sau khi rớt WebSocket. Phòng được giữ `signaling.room-grace` (60 s) sau khi sharer rớt. Phòng không còn (server restart) → tạo lại đúng mã cũ (cần mật khẩu). Sai token → `RESUME_DENIED`.
- `join-room` có thêm `connected` (video của viewer vẫn chạy) → sharer không tạo kết nối mới. `viewer-joined` chuyển tiếp field này.
- `offer`/`answer`/`ice-candidate`: `data` có thêm `gen` (thế hệ peer connection), offer ICE restart có `iceRestart: true`. Server không đọc, chỉ chuyển tiếp.
- Client: WebSocket tự nối lại (exponential backoff + full jitter, tối đa 10 lần), heartbeat ping/pong 25 s.

Quy tắc server: phòng đầy (`maxViewers`) → `ROOM_FULL`. Cùng `viewerId` join lại → **đóng session cũ** (#13). Sharer rớt WebSocket → giữ phòng `room-grace` (60 s) chờ `resume-room`; hết giờ mới xoá phòng và báo `room-closed` (GĐ6). Sharer bấm Dừng → phòng vẫn còn, viewer về WAITING.

---

## 6. Key decisions + trade-offs

| # | Chọn | Bỏ | Vì sao | Từ câu |
|---|---|---|---|---|
| D1 | **WebRTC** | HLS / RTMP | Cần trễ < 500 ms. HLS trễ 2–10 s | #3 |
| D2 | **P2P** | SFU (LiveKit) | 1 viewer, upload dư. SFU cần VPS, thêm chi phí và độ phức tạp | #7, #23, #33 |
| D3 | **In-memory** (`RoomRegistry` interface) | DB / Redis | State gắn với WebSocket đang sống, restart thì mất kết nối dù có DB | #8, #29 |
| D4 | **Mã phòng ngẫu nhiên** (SecureRandom) | Keycloak / login | Vài người bạn. Keycloak là cả một server + DB riêng | #28, #30 |
| D5 | **Server ở nhà + Cloudflare Tunnel** | VPS | Signaling gần như không tốn tài nguyên, video không qua server. 0 đồng, có HTTPS sẵn | #33 |
| D6 | **WebSocket thuần** (`WebSocketHandler`) | STOMP / Socket.IO / SSE | Cần 2 chiều. STOMP thêm broker semantics không cần. Thuần thì học được lifecycle | GĐ2 |
| D7 | **Angular build nằm trong Spring Boot** | 2 server riêng | Cùng origin → không CORS, 1 process, 1 tunnel | Đơn giản |
| D8 | **Sharer tạo offer** | Viewer tạo offer | Sharer có track. Một quy tắc cố định → tránh "glare" (2 bên cùng offer) | #15 |

---

## 7. Failure modes (MVP)

| Sự cố | Hệ quả | MVP xử lý | V2 |
|---|---|---|---|
| Spring Boot chết khi đang xem | Video **vẫn chạy**, không ai vào mới được | Không cần làm gì | WS tự nối lại (backoff + jitter) |
| Mạng viewer rớt vài giây | Video đứng | Viewer F5 | ICE restart, tự hồi phục |
| Tab share đóng / máy sleep / game crash | Track kết thúc | Sharer WS đóng → B báo `stream-stopped`, viewer về WAITING | |
| Viewer mở tab thứ 2 | 2 session cùng `viewerId` | Session mới thắng, đóng session cũ | |
| P2P không xuyên được NAT (4G) | Không có hình | Báo lỗi rõ ràng | coturn (TURN) |
| Tin rác / quá lớn / sai định dạng | Có thể làm crash handler | Validate + giới hạn 64 KB → `error` | Rate limiting |
| Người lạ đoán mã phòng | Xem trộm | Mã ~128 bit, không đoán được. Phòng đầy thì từ chối | Mật khẩu phòng / link có hạn |
| Cloudflare Tunnel đứt | Viewer mới không tải được trang. Video đang chạy **vẫn chạy** | Chạy lại `cloudflared` | Script bật/tắt |
| Upload/download tụt | Congestion control hạ bitrate. Giữ độ nét, giảm fps (#4) | `degradationPreference` | |

---

## ❓ Việc còn lại trước khi vẽ sơ đồ
1. ~~Chốt scope~~ ✅ MVP 1 viewer.
2. Người xem đo lại bằng speed.cloudflare.com để xác nhận "8 MB" = 8 MB/s (#1). Đang giả định 64 Mbps.
3. ~~#8, #18, #23~~ ✅ đã chốt.
4. Để sau GĐ1: #15, spike âm thanh/echo.
