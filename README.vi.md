# share-screen

> 🇬🇧 [English](README.md) · 🇻🇳 **Tiếng Việt**

App share màn hình **1440p 60fps** cho bạn bè xem bằng trình duyệt, chạy trên máy của bạn, chỉ bật khi dùng.
Đồng thời là một project **học system design qua project thật**: mỗi quyết định đều có lý do, có số đo, có bài "tự phá" để kiểm chứng.

## Tính năng

- **Chất lượng cao**: chọn độ phân giải (1440p / 1080p / 720p) × fps (30 / 60 / 90), codec (H.264 / AV1 / VP9 / VP8), chế độ Game hoặc Chữ. **Đổi ngay khi đang phát**, người xem không bị ngắt.
- **Có âm thanh hệ thống**, player riêng cho desktop (phím tắt) và điện thoại (chạm đúp toàn màn hình, tự xoay ngang). **Âm lượng tới 400 %** cho từng người xem, để cân với tiếng Discord đang call (Web Audio gain + compressor + limiter, không rè).
- **Người xem chỉ cần mở link**, không cài gì, không đăng nhập. Giao diện có **tiếng Việt và tiếng Anh** (chuyển ở thanh trên cùng, trình duyệt nhớ lựa chọn).
- **Panel số liệu realtime** cho từng người xem: độ phân giải, fps, bitrate, RTT, mất gói, jitter, encoder, `qualityLimitationReason`.
- **Một cú double-click** (`start.bat`) bật mọi thứ và mở link public qua Cloudflare Tunnel. **Đóng cửa sổ là tắt hết**.
- **Tự hồi phục**: rớt mạng, server restart, F5 trang Share đều không bắt người xem tải lại trang.
- **Bảo mật cơ bản**: một mật khẩu chung cho người share và người xem (kiểm tra ở backend, giới hạn số lần sai theo từng IP nên bot không khoá được bạn bè), nút **Mời ra** cho từng người xem, kết nối chết được dọn sau ~70 s, xem tốt trên điện thoại (giữ màn hình sáng, Picture-in-Picture, một chạm chuyển 1080p + H264 khi có người xem bằng điện thoại), mã phòng 128 bit, server chỉ nghe `127.0.0.1`, secret không nằm trong code.

### Voice channel (branch `feature/voice`, xem [docs/vi/VOICE.md](docs/vi/VOICE.md))

- **Voice kiểu Discord cho 2–5 người bạn** ở `/app`: thanh server, kênh đàm thoại, avatar tròn sáng viền khi ai đó nói, mute / deafen / ngắt kết nối, volume từng người tới 400 %.
- **Voice Activity hoặc Push to Talk** (công tắc trong setting), chọn mic/loa, khử echo, khử ồn, tự cân âm lượng, thử mic.
- **Go Live**: stream màn hình vào kênh tới 1440p60; người khác tự chọn **Watch Stream** (tối đa 3 người xem mỗi stream, nhiều người live cùng lúc).
- **Tài khoản** khai trong `signaling/secrets.properties` (không có trang đăng ký), cookie HttpOnly có chữ ký, sống qua cả lúc restart server. Cần domain cố định (`signaling.public-url`, named tunnel).
- Thêm một người bạn: build một lần, chạy `scripts\add-user.ps1`, dán dòng `voice.users.<tên>=…` được in ra vào `signaling/secrets.properties`, đặt `voice.session-secret` (32+ ký tự ngẫu nhiên), và có thể thêm `voice.admins=<tên bạn>` để mời người khác ra khỏi voice. Từng bước: [docs/vi/VOICE-SETUP.md](docs/vi/VOICE-SETUP.md).

## Kiến trúc trong một câu

Spring Boot chỉ **giới thiệu** hai trình duyệt với nhau qua WebSocket (*control plane*). Video và âm thanh đi **thẳng P2P** bằng UDP, mã hoá DTLS-SRTP (*media plane*), không qua server và không qua Cloudflare. Server chết thì video đang chạy vẫn tiếp tục.

```
 Trình duyệt Share ──WebSocket──▶ Spring Boot ◀──WebSocket── Trình duyệt View
        │                     (signaling, vài KB)                    ▲
        └════════════ video + audio P2P (UDP, ~15 Mbps) ═════════════┘
```

Sơ đồ đầy đủ, protocol, các quyết định và trade-off: [docs/DESIGN.md](docs/vi/DESIGN.md).

## Yêu cầu

| | Bắt buộc | Ghi chú |
|---|---|---|
| Windows 10/11 | ✅ | Script `start.bat` dùng PowerShell + Windows Job Object. Phần code Java/Angular chạy được mọi nơi |
| JDK 21+ | ✅ | Ví dụ Eclipse Temurin |
| Node.js 22 | Khi build | Script tự tìm qua `fnm` nếu có |
| `cloudflared` | Để bạn bè xem qua internet | `scoop install cloudflared` hoặc `winget install --id Cloudflare.cloudflared` |
| Chrome / Edge | ✅ | Người share dùng Chrome trên máy tính. Người xem: Chrome máy tính hoặc Android |

## Chạy nhanh

1. **Đặt mật khẩu** (nên làm): copy `signaling/secrets.properties.example` thành `signaling/secrets.properties`, điền `signaling.share-password=...`. File này đã bị gitignore.
2. **Double-click `start.bat`**. Lần đầu sẽ build (khoảng 1 phút), rồi tự mở Chrome vào trang Share qua link `https://….trycloudflare.com`.
3. Nhập mật khẩu → **Chọn màn hình** → **Bắt đầu phát** → **Copy link** → gửi cho bạn bè.
4. Xong thì **Ctrl+C hoặc đóng cửa sổ**: Spring Boot và tunnel tắt, link chết ngay.

Muốn có âm thanh: share **cả màn hình** (hoặc một tab) và bật "Chia sẻ âm thanh hệ thống".

Tham số của `start.bat` / `scripts\start.ps1`: `-Build` (build lại dù không đổi) · `-NoTunnel` (chỉ chạy trên máy) · `-NoBrowser` (không mở Chrome) · `-PublicUrl https://share.example.com` (chỉ dùng cùng `-NoTunnel`: tunnel chạy chỗ khác, ví dụ named tunnel của Cloudflare chạy như service; banner và Chrome dùng địa chỉ này) · `-QuickTunnel` (bỏ qua `signaling.public-url`, mở Quick Tunnel). Log nằm ở `logs/`.

**Địa chỉ cố định (named tunnel):** đặt `signaling.public-url=https://share.<tên-miền-của-bạn>` trong `signaling/secrets.properties` (bị gitignore nên tên miền không vào repo) và thêm cùng địa chỉ vào `signaling.allowed-origins`, nếu không WebSocket bị 403. Khi đó chỉ cần bấm đúp `start.bat`: không mở Quick Tunnel, banner và Chrome dùng địa chỉ đó. Truyền `-NoTunnel`, `-PublicUrl` hoặc `-QuickTunnel` thì ghi đè.

## Chạy thủ công / phát triển

```powershell
cd web; npm ci; npm run build; cd ..
```

```powershell
cd signaling; .\mvnw.cmd -DskipTests clean package; cd ..
```

```powershell
java -jar signaling\target\signaling-0.0.1-SNAPSHOT.jar
```

Mở `http://localhost:47080/share`. Chạy jar **từ thư mục gốc** để Spring Boot đọc được `signaling/secrets.properties`.

- **Sửa giao diện có hot reload:** chạy jar như trên, rồi `cd web; npm start` và mở `http://localhost:4200/share` (`/ws` được proxy sang 47080).
- **Test backend:** `cd signaling; .\mvnw.cmd test`
- **Mở ra internet bằng tay:** `cloudflared tunnel --url http://127.0.0.1:47080`, rồi mở trang Share **bằng link tunnel** (mở bằng localhost thì link mời cũng là localhost).

## Cấu hình

| Thuộc tính | Mặc định | Ý nghĩa |
|---|---|---|
| `signaling.share-password` | (trống) | Mật khẩu **dùng chung**: người share cần để tạo phòng, người xem cần để vào xem. Trống = ai có link cũng vào được (script sẽ cảnh báo) |
| `signaling.max-viewers` | `1` | Số người xem tối đa mỗi phòng (P2P: mỗi người xem tốn thêm upload + một lần encode) |
| `signaling.room-grace` | `60s` | Giữ phòng bao lâu khi người share rớt kết nối |
| `signaling.turn.key-id` / `api-token` | (trống) | Cloudflare Realtime TURN, chỉ cần khi người xem dùng 4G/5G bị NAT chặn. **Có tính phí** ($0.05/GB khi video thật sự đi qua relay) |

Đặt trong `signaling/secrets.properties` hoặc biến môi trường (`SIGNALING_SHAREPASSWORD`, `SIGNALING_TURN_KEYID`, `SIGNALING_TURN_APITOKEN`).

## Giới hạn đã biết

- **Người xem dùng 4G/5G** thường cần TURN (NAT của nhà mạng di động chặn P2P). Wi-Fi nhà khác thường không cần.
- **Cloudflare Quick Tunnel** dành cho thử nghiệm: mỗi lần chạy là một link mới, không cam kết uptime.
- Mặc định **1 người xem**. Nhiều người xem cần SFU (xem [ROADMAP](docs/vi/ROADMAP.md), GĐ 7–8), chưa làm.
- Người xem thấy được **IP public** của người share (đặc điểm của P2P). Chỉ gửi link cho người bạn tin.
- Share **cả màn hình** kèm âm thanh thì gửi toàn bộ âm thanh máy, có cả **giọng trong Discord** (bạn bè nghe vọng lại). Hãy share **một cửa sổ** và chọn âm thanh **của cửa sổ** trong hộp thoại của Chrome (Chrome 141+, nếu nền tảng hỗ trợ), hoặc tắt âm thanh trên trang Share.
- Script khởi động chỉ dành cho Windows.

## Học system design qua project này

| File | Nội dung |
|---|---|
| [docs/7D.md](docs/vi/7D.md) | **Khung 8 chữ Đ** (Đo, Đọc, Đợi, Đúp, Đổ, Đông, Đúng, Đơn giản) và cách từng chữ dẫn tới quyết định thật trong project |
| [docs/DESIGN.md](docs/vi/DESIGN.md) | Requirements, back-of-envelope, sơ đồ, protocol, 8 quyết định + trade-off, failure modes |
| [docs/ROADMAP.md](docs/vi/ROADMAP.md) | Lộ trình 7 giai đoạn: làm gì · review gì · học gì · tự phá gì |
| [docs/measurements.md](docs/measurements.md) | Số đo thật: speed test, `getStats()` trước và sau mỗi lần tối ưu |
| [docs/VOICE.md](docs/vi/VOICE.md) | Tính năng tiếp theo (đề xuất): voice channel kiểu Discord cho 2–5 người, chung app |
| [docs/GLOSSARY.md](docs/vi/GLOSSARY.md) | Thuật ngữ: SDP, ICE, STUN/TURN, NAT, SFU, jitter, backoff… |
| [docs/JOURNAL.md](docs/JOURNAL.md) | Nhật ký học |
| [CLAUDE.md](CLAUDE.md) | Hướng dẫn cho AI mentor (project được làm cùng Claude theo kiểu mentor, không phải viết hộ) |

## Cấu trúc thư mục

```
signaling/   Spring Boot 4 (Java 21): WebSocket signaling, phòng in-memory, TURN credential, mật khẩu
web/         Angular 22: trang Share, trang View, LivePlayer, getStats panel
scripts/     start.ps1: build + chạy + tunnel, tắt hết khi đóng cửa sổ (Job Object)
docs/        Tài liệu design và học tập
start.bat    Double-click để chạy
```

## Lưu ý

- Project độc lập, **không liên quan** tới Discord, Cloudflare, Google hay bất kỳ công ty nào được nhắc tới. Tên các sản phẩm đó chỉ dùng để mô tả.
- Bạn chịu trách nhiệm về **nội dung mình chia sẻ** (ví dụ phim hoặc trận đấu có bản quyền) và tuân thủ điều khoản của Cloudflare khi dùng tunnel/TURN.

## License

[MIT](LICENSE): được dùng, sửa, phân phối lại, kể cả thương mại, miễn giữ thông báo bản quyền.
