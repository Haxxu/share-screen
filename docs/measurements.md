# Số đo

## Giai đoạn 0: speed test (speed.cloudflare.com)

Quy tắc: đo buổi tối, 3 lần, **lấy số thấp nhất**. "Loaded" = latency khi đang tải xuống / tải lên.

### Phía tôi (Viettel, IPv6, server test: Singapore)

| # | Ngày giờ | Kết nối | Download | Upload | Latency idle | Loaded ↓ / ↑ | Jitter | Packet loss |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-11-26 21:41 | ? (LAN/Wi-Fi) | 382 Mbps | 541 Mbps | 34 ms | 24.9 / 47.4 ms | 11.7 ms | 0% |
| 2 | ? | ? | 449 Mbps | 423 Mbps | 34.8 ms | ? | 10.9 ms | ? |
| 3 | | | | | | | | |

### Phía người xem

| # | Ngày giờ | Kết nối | Download | Latency idle | Jitter | Packet loss | Nhà mạng |
|---|---|---|---|---|---|---|---|
| 1 | ? | ? | "8 MB" → giả định 8 MB/s ≈ 64 Mbps ⚠️ cần speed test (Mbps) xác nhận | ? | ? | ? | ? |

## GĐ1 baseline: localhost, 2 tab, chưa chỉnh gì (2026-11-27 20:12)

Nguồn: `chrome://webrtc-internals`, outbound-rtp video.

| Độ phân giải | fps | Bitrate | targetBitrate | Codec | Encoder | QP trung bình | qualityLimitation |
|---|---|---|---|---|---|---|---|
| 2560×1440 | 35 (mục tiêu 60) | 2.49 Mbps | 2.49 Mbps | VP8 | libvpx (CPU) | ~67 / 127 | `none` (trước đó `bandwidth` 28.7 s lúc khởi động) |

| **Sau `maxBitrate` 15 Mbps** (21:26) | 2560×1440 | **43** | **3.5** Mbps (dùng thật) | 5.9 Mbps | VP8 | libvpx (CPU), 4.5 ms/frame | **~21** | `none` (`bandwidth` chỉ 3.6 s) |

PSNR-Y trung bình: 39.4 dB → **46.2 dB**. Bitrate thật (3.5) < target (5.9) → encoder **không cần thêm** bitrate cho nội dung này. fps 43 không bị giới hạn bởi CPU hay bandwidth → nghi do **capture**, cần xem `media-source.framesPerSecond`.

Nhận xét baseline: bitrate dính trần mặc định khoảng 2.5 Mbps → ~0.02 bit/pixel (cần 0.05–0.09) → mờ. Encode 4.2 ms/frame → CPU chưa phải nút cổ chai.

### Kết luận
> Upload của tôi là ___ Mbps (min của 3 lần), mục tiêu là ___ với `maxBitrate` ≤ ___ Mbps.

## Voice: hiệu năng client và server (2026-12-20)

Cách đo: 2 tab trong browser pane (alice ở `localhost`, bob ở `127.0.0.1`), mic giả (sóng sin), chặn đường ra loa (im lặng hoàn toàn). Tab alice ở trước, gọi 30 giây. Đo bằng `PerformanceObserver('longtask')`, bọc `setInterval` để đếm số lần gọi và thời gian JS, `performance.memory`. Server chạy từ `target/classes` trên port 47099 (không đụng jar đang chạy).

| | Trước (commit b74e98a) | Sau (Tailwind + lazy route + AudioWorklet + JVM gọn) |
|---|---|---|
| JS tải lần đầu (trang login) | 448 KB thô / ~112 KB nén, một bundle cho mọi trang | **284 KB + CSS 35 KB** thô / **~84 KB** nén; voice là chunk riêng 106 KB (24 KB nén), chỉ tải khi vào `/app` |
| Timer trên main thread khi gọi | 60,5 lần/giây (mic 50 Hz + vòng đang nói 10 Hz) | **10,5 lần/giây** (chỉ vòng đang nói; worklet gửi ~12 tin/giây qua port, không phải timer) |
| Thời gian JS trong timer | 2,1 ms/giây | **1,36 ms/giây** |
| Tác vụ dài (> 50 ms) | 0 | 0 |
| Heap JS | ~4–4,5 MB | ~6,4–6,8 MB |
| Mic mở sau khi có tiếng (Voice Activity) | vòng 20 ms trên main thread (bị hãm ~1 s khi tab chạy nền và im lặng) | **43 ms**, quyết định trên luồng âm thanh (AudioWorklet), không phụ thuộc timer |

Server (JVM, sau 200 request, đo RSS bằng `Get-Process`):

| Cấu hình | Khởi động | RAM (RSS) | Private | Thread |
|---|---|---|---|---|
| Mặc định | 2,3 s | 191 MB | 247 MB | 59 |
| SerialGC + `-Xmx96m` | 2,3 s | 168 MB | 210 MB | 29 |
| **SerialGC + `-Xmx96m` + C1 + `-Xss512k` + Tomcat 20 thread (đã chọn)** | **1,5 s** | **154 MB** | **194 MB** | **32** |
| Như trên + `-Xmx64m` | 1,6 s | 142 MB | 161 MB | 32 |

Nhận xét: app vốn đã nhẹ (0 tác vụ dài, vài ms JS/giây); thắng lớn nhất là **tải trang** (lazy route) và **độ tin cậy của Voice Activity khi tab chạy nền**. Heap tăng ~2 MB do chunk voice + CSS Tailwind, không đáng kể. Chưa đo được: hãm timer thật khi tab ẩn (tab trong browser pane không bị coi là ẩn) → cần thử thật: chơi game, im lặng 1 phút rồi nói.
