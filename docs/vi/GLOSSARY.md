# Thuật ngữ

> 🇬🇧 [English](../GLOSSARY.md) · 🇻🇳 **Tiếng Việt**

Mỗi mục: giải thích ngắn · ví dụ trong project · gặp ở giai đoạn nào. Gặp từ mới thì thêm vào đây bằng lời của bạn.

## Mạng

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **Bandwidth** | Đường ống rộng bao nhiêu (bit/giây) | Upload 423 Mbps, download người xem ~64 Mbps | 0 |
| **Mbps vs MB/s** | Megabit/s vs Megabyte/s. 1 MB/s = 8 Mbps. Speed test dùng Mbps, IDM/Steam dùng MB/s | "8 MB" của người xem | 0 |
| **Latency** | Thời gian một gói đi hết đường (ms) | 34 ms tới Singapore | 0 |
| **RTT** | Round-trip time: đi + về | `getStats()` có `currentRoundTripTime` | 4 |
| **Jitter** | Latency dao động bao nhiêu giữa các gói | 10.9 ms. Bên nhận phải có jitter buffer → thêm trễ | 0, 4 |
| **Bufferbloat** | Đẩy sát 100% băng thông → router xếp hàng → latency tăng vọt | Lý do `maxBitrate` ≤ 65% | 0, 4 |
| **Packet loss** | % gói bị mất | Mất vài frame không sao (#26) | 4 |
| **UDP vs TCP** | TCP: đảm bảo đủ và đúng thứ tự, mất thì gửi lại (chờ). UDP: gửi rồi thôi | Video dùng UDP: trễ thì bỏ, không chờ | 3 |
| **NAT** | Router nhà dùng 1 IP public cho nhiều máy trong nhà. Từ ngoài không gọi thẳng vào máy được | Lý do P2P khó | 3 |
| **CGNAT / symmetric NAT** | NAT nhiều tầng của nhà mạng (hay gặp ở 4G). STUN thường không xuyên được | Người xem dùng Android 4G → có thể cần TURN | 3 |

## WebRTC

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **Signaling** | Trao đổi thông tin để 2 bên tìm và kết nối với nhau. WebRTC **không** quy định cách làm | GĐ1 copy/paste tay, GĐ2 dùng WebSocket | 1, 2 |
| **Control plane / Media plane** | Đường điều khiển (nhẹ, lúc kết nối) vs đường dữ liệu (nặng, liên tục) | Spring Boot = control plane, video P2P = media plane | 2 |
| **SDP** | Văn bản mô tả "tôi gửi gì, codec gì, độ phân giải gì" | Nội dung của offer/answer | 1 |
| **Offer / Answer** | Bên A đề nghị (offer), bên B đồng ý và trả lời (answer) | Sharer luôn tạo offer (D8) | 1 |
| **ICE** | Thuật toán thử mọi đường có thể giữa 2 máy, chọn đường tốt nhất | | 1, 3 |
| **ICE candidate** | Một "địa chỉ thử được": `host` (IP LAN), `srflx` (IP public qua STUN), `relay` (qua TURN) | Xem trong `chrome://webrtc-internals` | 1, 3 |
| **Trickle ICE** | Gửi candidate dần dần khi tìm được, không đợi đủ hết → kết nối nhanh hơn | Tin `ice-candidate` | 2 |
| **STUN** | Server "soi gương": cho biết IP:port public của bạn là gì. Rẻ, có sẵn miễn phí | `stun.l.google.com` | 3 |
| **TURN** | Server **chuyển tiếp** video khi P2P thất bại. Tốn băng thông của server TURN | coturn, V2 | 3 |
| **Glare** | Hai bên cùng gửi offer một lúc → rối | Tránh bằng quy tắc "sharer luôn offer" | 2 |
| **SRTP** | RTP (giao thức media) có mã hoá. WebRTC luôn mã hoá | Media plane | 3 |
| **`getDisplayMedia`** | API xin quyền share màn hình. Cần HTTPS hoặc localhost | Trang Share | 1 |
| **`getStats()`** | API lấy số liệu kết nối (fps, bitrate, loss…) | Panel số liệu | 4 |
| **`qualityLimitationReason`** | Vì sao encoder đang hạ chất lượng: `bandwidth`, `cpu`, `none` | Tiêu chí "đạt" | 4 |
| **Congestion control** | WebRTC tự đo mạng và tăng/giảm bitrate | Lý do "tự điều chỉnh chất lượng" nằm ở phía gửi | 4 |

## Video

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **Codec** | Cách nén video: H.264, VP9, AV1 (mới hơn → nén tốt hơn nhưng nặng hơn / ít máy hỗ trợ hơn) | Thử bằng `setCodecPreferences` | 4 |
| **Hardware vs software encode** | Nén bằng chip trên card đồ hoạ (nhanh, nhẹ CPU) vs bằng CPU | RX 9070 XT, xem `encoderImplementation` | 4 |
| **Bitrate** | Số bit mỗi giây của video sau khi nén | 1440p60 ≈ 12–20 Mbps | 0, 4 |
| **Glass-to-glass latency** | Từ lúc màn hình bạn đổi tới lúc màn hình người xem đổi | Mục tiêu < 500 ms | 4 |
| **SFU** | Server nhận 1 luồng, chia ra cho nhiều người xem | Later (4–10 viewer), LiveKit | 7 |
| **Simulcast** | Gửi cùng lúc nhiều bản chất lượng để SFU chọn cho từng người xem | Later | 7 |
| **HLS** | Chia video thành file nhỏ phát qua CDN. Scale cực tốt nhưng trễ 2–10 s | Không dùng (D1) | 8 |

## Voice

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **`getUserMedia`** | API xin quyền dùng mic (hoặc camera). Nhận constraint như `deviceId`, `echoCancellation` | Mic trong voice channel | V0 |
| **AEC / NS / AGC** | Khử echo (bỏ tiếng loa của mình khỏi mic) / khử ồn / tự cân âm lượng | Bản có sẵn của Chrome, bật tắt trong setting (VD8) | V0 |
| **Opus** | Codec âm thanh WebRTC dùng: tốt từ ~16 kbps giọng nói tới 128+ kbps nhạc | ~32 kbps mono cho voice, 128 kbps stereo cho âm thanh share màn hình | V0 |
| **Jitter buffer** | Bên nhận giữ gói một chút để phát đều dù jitter. Lớn hơn = mượt hơn nhưng trễ hơn | `jitterBufferDelay` trong ngân sách độ trễ | V0 |
| **Packet loss concealment** | Decoder tự "bịa" âm thanh hợp lý cho gói bị mất | `concealedSamples` trong `getStats()` | V0 |
| **Độ trễ miệng tới tai** | Từ lúc nói tới lúc người kia nghe. < 150 ms là tốt, > 400 ms bắt đầu nói đè nhau | Mục tiêu < 200 ms | V0 |
| **Mesh** | Mỗi người nối thẳng với mọi người khác: n(n−1)/2 kết nối | Voice channel tới ~6 người (VD2) | V2 |
| **Perfect negotiation** | Pattern WebRTC: một bên "lịch sự", nhường khi cả hai cùng offer (glare) | Không cần: người mới luôn offer (VD5) | V2 |
| **`replaceTrack`** | Đổi track mà sender đang gửi, không renegotiate | Đổi mic giữa cuộc gọi | V1 |
| **`setSinkId`** | Chọn thiết bị phát cho audio element hoặc `AudioContext` | Setting thiết bị phát | V1 |
| **Mute vs deafen** | Mute: người khác không nghe mình. Deafen: mình không nghe người khác (và tự mute luôn) | Nút 🎙️ và 🎧 | V1 |
| **Autoplay policy** | Trình duyệt chặn phát âm thanh tới khi người dùng thao tác với trang | "Bấm để vào lại" sau khi F5 | V1 |
| **`getSynchronizationSources`** | Thông tin từng receiver, có `audioLevel` hiện tại của âm thanh tới | Chỉ báo đang nói, tính tại máy (VD9) | V2 |
| **RNNoise** | Bộ khử ồn bằng mạng nơ-ron nhỏ, chạy trong trình duyệt qua WASM | Sau này, chỉ khi NS có sẵn không đủ | Later |
| **Transceiver** | Cặp gửi+nhận cho một đường media trong peer connection, có `direction` (`sendrecv`, `recvonly`…) | Spike V0: mic của cả hai bên đi chung một transceiver, không renegotiate | V0 |
| **Voice Activity / noise gate** | Chỉ truyền khi mức âm vào vượt ngưỡng ("độ nhạy đầu vào") | Input mode mặc định, giống Discord (VD15) | V2 |
| **Hang time** | Cổng còn mở thêm bao lâu sau khi mức âm tụt xuống, để không cắt mất cuối chữ | ~300 ms cho Voice Activity | V2 |
| **Push to Talk (PTT)** | Chỉ truyền khi đang giữ một phím, có độ trễ khi nhả. Trình duyệt chỉ thấy phím khi trang đang được focus | Công tắc trong setting (VD15); tự nhả khi `blur` | V2 |
| **Go Live / opt-in fan-out** | Một người stream; người khác tự chọn xem. Mỗi người xem là thêm một luồng gửi (và với P2P, thêm một lần encode) | Stream kiểu Discord, tối đa 3 người xem (VD17) | V4 |
| **AudioWorklet** | JavaScript chạy trên luồng xử lý âm thanh của trình duyệt, theo từng khối (128 mẫu), không chạy trên main thread của trang | Cổng Voice Activity: không bị chậm khi tab chạy nền | Perf |
| **Timer throttling** | Trình duyệt làm chậm `setTimeout`/`setInterval` ở tab chạy nền (khoảng 1 lần/giây, còn ít hơn sau vài phút) để tiết kiệm pin | Lý do vòng mic 20 ms cũ có thể mất chữ đầu | Perf |
| **Lazy loading (chia nhỏ code)** | Chia app thành nhiều phần, chỉ tải khi route cần tới | Trang login / trang khách không tải code voice | Perf |

## Backend / System design

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **WebSocket** | Kết nối 2 chiều mở liên tục. HTTP thì client hỏi, server mới trả lời | Signaling `/ws` | 2 |
| **Thread safety** | Nhiều luồng cùng sửa một dữ liệu mà không hỏng | `ConcurrentHashMap`, gửi tin trên 1 session | 2 |
| **Atomic operation** | Kiểm tra + sửa trong một bước không bị chen ngang | Check phòng đầy + thêm viewer (#25) | 2 |
| **Idempotency** | Làm 2 lần cho kết quả như 1 lần | Bấm Share 2 lần vẫn 1 phòng (#14) | 2 |
| **Backoff + jitter** | Thử lại với khoảng chờ tăng dần + ngẫu nhiên, để không dồn dập | WS tự nối lại, V2 | 6 |
| **Tunnel** | Máy nhà mở kết nối **ra** Cloudflare, Cloudflare chuyển request vào. Không cần mở port router | Cloudflare Tunnel | 3 |
| **BCrypt** | Hàm băm password cố tình chậm (cost factor) và có salt, nên lộ hash thì đoán vẫn rất tốn | Các dòng tài khoản trong `secrets.properties` (VD10) | V1a |
| **Token ký HMAC** | Dữ liệu + chữ ký có khoá: server kiểm tra lại được mà không cần lưu | Session token không lưu trạng thái, sống qua restart (VD13) | V1a |
| **Stateful vs stateless session** | Server nhớ từng session trong bảng, hay client tự mang bằng chứng có chữ ký. Stateless sống qua restart nhưng khó thu hồi từng cái | Chọn: stateless (VD13) | V1a |
| **Cookie HttpOnly** | Cookie mà JavaScript không đọc được, chỉ trình duyệt tự gửi đi | Session cookie: lỗi XSS không lấy cắp được (VD14) | V1a |
| **CSRF / `SameSite`** | Trang khác khiến trình duyệt của bạn gửi request kèm cookie của bạn / cờ cookie chặn chuyện đó | `SameSite=Strict` cho session cookie | V1a |
| **Cross-site WebSocket hijacking** | CSRF cho WebSocket: trang khác mở WebSocket tới server mình và trình duyệt tự gắn cookie | Chặn bằng kiểm tra Origin ở `/ws` | V1a |
| **Username enumeration** | Dò ra username nào có thật nhờ lỗi khác nhau hoặc thời gian phản hồi khác nhau | Cùng một lỗi + hash BCrypt giả cho user không tồn tại | V1a |
| **Atomic rename** | Ghi file mới bên cạnh file cũ, rồi rename đè lên file cũ trong một bước, nên nếu crash thì còn nguyên file cũ hoặc file mới, không bao giờ có file ghi dở | Tên hiển thị trong `data/profiles.json` (VD18) | V5 |
