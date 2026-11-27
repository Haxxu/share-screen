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

### Kết luận
> Upload của tôi là ___ Mbps (min của 3 lần), mục tiêu là ___ với `maxBitrate` ≤ ___ Mbps.
