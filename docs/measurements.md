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
