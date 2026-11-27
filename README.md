# Screen Share 1440p60

App share màn hình 1440p60 cho bạn bè xem qua trình duyệt, thay cho Discord free (720p30).
Đồng thời là project **học system design qua project thật**.

**Đang ở:** Giai đoạn 2 (signaling server Spring Boot). Chạy trên localhost, chưa qua internet.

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

## Chạy (GĐ2: Spring Boot phục vụ cả trang web lẫn signaling)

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
