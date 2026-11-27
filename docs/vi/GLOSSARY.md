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

## Backend / System design

| Thuật ngữ | Nghĩa | Trong project | GĐ |
|---|---|---|---|
| **WebSocket** | Kết nối 2 chiều mở liên tục. HTTP thì client hỏi, server mới trả lời | Signaling `/ws` | 2 |
| **Thread safety** | Nhiều luồng cùng sửa một dữ liệu mà không hỏng | `ConcurrentHashMap`, gửi tin trên 1 session | 2 |
| **Atomic operation** | Kiểm tra + sửa trong một bước không bị chen ngang | Check phòng đầy + thêm viewer (#25) | 2 |
| **Idempotency** | Làm 2 lần cho kết quả như 1 lần | Bấm Share 2 lần vẫn 1 phòng (#14) | 2 |
| **Backoff + jitter** | Thử lại với khoảng chờ tăng dần + ngẫu nhiên, để không dồn dập | WS tự nối lại, V2 | 6 |
| **Tunnel** | Máy nhà mở kết nối **ra** Cloudflare, Cloudflare chuyển request vào. Không cần mở port router | Cloudflare Tunnel | 3 |
