# Screen Share 1440p60

App share màn hình 1440p60 cho bạn bè xem qua trình duyệt, thay cho Discord free (720p30).
Đồng thời là project **học system design qua project thật**.

**Đang ở:** Giai đoạn 3 (qua internet bằng Cloudflare Tunnel + STUN).

## Đọc theo thứ tự này

| File | Dùng để | Khi nào mở |
|---|---|---|
| [docs/ROADMAP.md](docs/ROADMAP.md) | Lộ trình, đang ở giai đoạn nào | Đầu mỗi buổi làm |
| [docs/DESIGN.md](docs/DESIGN.md) | Requirements, sơ đồ, protocol, quyết định, failure modes | Trước khi code một phần mới |
| [docs/GLOSSARY.md](docs/GLOSSARY.md) | Giải thích thuật ngữ (SDP, ICE, NAT…) | Khi gặp từ quên |
| [docs/measurements.md](docs/measurements.md) | Số đo mạng, số `getStats()` | Khi chỉnh chất lượng |
| [docs/JOURNAL.md](docs/JOURNAL.md) | Nhật ký: học gì, quyết gì, chưa hiểu gì | Cuối mỗi giai đoạn |
| [CLAUDE.md](CLAUDE.md) | Hướng dẫn cho Claude (vai trò mentor) | Ít khi cần |

## Architecture một câu

Spring Boot chỉ **giới thiệu** 2 trình duyệt với nhau qua WebSocket (control plane). Video đi **thẳng P2P** bằng UDP (media plane), không qua server. Chi tiết xem [DESIGN.md §4](docs/DESIGN.md).

## ▶ Dùng hằng ngày: double-click `start.bat`

Một cửa sổ mở ra và làm hết: build lại nếu code đổi → bật Spring Boot (chỉ nghe `127.0.0.1`) → mở Cloudflare Tunnel → mở Chrome vào trang Share.
**Ctrl+C hoặc đóng cửa sổ = tắt hết**, link chết ngay. Kể cả khi bấm X hay script bị kill: Windows Job Object tự giết Spring Boot và cloudflared.

Cần sẵn: JDK 21, `cloudflared`, Node 22 qua `fnm` (chỉ khi phải build). Log nằm ở `logs/`.

**Mật khẩu trang Share** (nên đặt): copy `signaling/secrets.properties.example` thành `signaling/secrets.properties`, điền `signaling.share-password=...`. Người xem không cần mật khẩu. Sai 3 lần thì bị ngắt kết nối; toàn server sai 10 lần trong 1 phút thì khoá 5 phút.

**Tự hồi phục (GĐ6):** rớt mạng, tắt/bật server, F5 trang Share đều không cần người xem F5. F5 trang Share giữ nguyên phòng và link (chỉ cần chọn màn hình + bấm phát lại).
Tham số (chạy `scripts\start.ps1` trực tiếp hoặc truyền qua `start.bat`): `-Build` build lại dù không đổi · `-NoTunnel` chỉ chạy trên máy · `-NoBrowser` không mở Chrome.

## Chạy thủ công (để hiểu từng bước, hoặc khi phát triển)

Cần: Node 22 (cài bằng `fnm`), JDK 21. Nếu terminal không có `node`, chạy dòng này trước:

```powershell
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression; fnm use 22
```

**Build và chạy** (1 cổng duy nhất là 8080):

```powershell
cd web; npm run build; cd ..
```

```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot"; cd signaling; .\mvnw.cmd -DskipTests clean package; cd ..
```

```powershell
& "$env:JAVA_HOME\bin\java.exe" -jar signaling\target\signaling-0.0.1-SNAPSHOT.jar
```

1. Mở `http://localhost:8080/share` → **Chọn màn hình** → xem preview → **Bắt đầu phát**.
2. Bấm **Copy link**, mở link đó ở tab khác (hoặc trình duyệt khác). Video tự hiện.

Muốn có âm thanh: share **cả màn hình** hoặc **một tab** và tick "Chia sẻ âm thanh hệ thống".

**Khi sửa giao diện** (hot reload): chạy jar như trên, rồi ở terminal khác `cd web; npm start` và mở `http://localhost:4200/share`. `/ws` được proxy sang 8080 (`web/proxy.conf.json`).

**Test backend:** `cd signaling; .\mvnw.cmd test`

## Cho bạn bè xem qua internet (GĐ3: Cloudflare Quick Tunnel)

Cài một lần: `scoop install cloudflared` (hoặc `winget install --id Cloudflare.cloudflared`).

1. Chạy Spring Boot như trên (cổng 8080).
2. Terminal khác: `cloudflared tunnel --url http://localhost:8080`, rồi tìm dòng `https://<tên-ngẫu-nhiên>.trycloudflare.com`.
3. **Mở trang Share bằng link đó**: `https://<tên>.trycloudflare.com/share`. Đừng mở bằng localhost, vì link mời sẽ là localhost.
4. Chọn màn hình → Bắt đầu phát → Copy link → gửi bạn.
5. Xem dòng "Đường kết nối": `srflx ↔ srflx` = P2P qua internet · `host ↔ host` = cùng mạng LAN · lỗi "NAT chặn" = cần TURN.
6. Xong thì **Ctrl+C** terminal cloudflared → link chết ngay, không ai vào được nữa.

## TURN cho người xem dùng 4G/5G (Cloudflare Realtime TURN)

Chỉ cần khi P2P bị NAT chặn (thường gặp ở mạng di động). Wi-Fi nhà khác thường **không** cần.
Giá: $0.05/GB **chỉ khi** video thật sự đi qua relay (~0.3 USD/giờ ở 15 Mbps). P2P trực tiếp vẫn miễn phí.

1. Cloudflare dashboard → **Realtime → TURN** → tạo TURN key → lấy **Key ID** và **API token**.
2. Copy `signaling/secrets.properties.example` thành `signaling/secrets.properties` rồi điền 2 giá trị đó (file đã gitignore).
3. Chạy jar **từ thư mục gốc project** (để Spring Boot tìm thấy `signaling/secrets.properties`). Log sẽ in `TURN: Cloudflare (ttl 240 phút)`.
4. Người xem trên 4G/5G: dòng "Đường kết nối" sẽ là `relay` = đang đi qua TURN.
