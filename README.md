# Screen Share 1440p60

App share màn hình 1440p60 cho bạn bè xem qua trình duyệt, thay cho Discord free (720p30).
Đồng thời là project **học system design qua project thật**.

**Đang ở:** Giai đoạn 0 (đo) + Design MVP. Chưa có code.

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

## Chạy (GĐ1: 2 tab trên cùng máy, copy/paste SDP)

Node được cài bằng `fnm`. Nếu terminal báo không có `node`, chạy dòng đầu tiên trước.

```powershell
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression; fnm use 22
```

```powershell
cd web; npm start
```

1. Tab 1 mở `http://localhost:4200/share` → **Chọn màn hình** → xem preview → **Tạo offer** → **Copy offer**.
2. Tab 2 mở `http://localhost:4200/view` → dán offer → **Tạo answer** → **Copy answer**.
3. Quay lại tab 1 → dán answer → **Kết nối**. Tab 2 hiện màn hình.

Muốn có âm thanh: share **cả màn hình** hoặc **một tab** và tick "Chia sẻ âm thanh hệ thống".
