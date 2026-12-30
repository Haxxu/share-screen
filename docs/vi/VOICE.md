# Design: voice channel

> 🇬🇧 [English](../VOICE.md) · 🇻🇳 **Tiếng Việt**

**Trạng thái: đề xuất, chưa code.** Đây là high-level design để thêm voice channel kiểu Discord vào share-screen, kèm đăng nhập cơ bản và giao diện giống Discord. Phần share màn hình cho khách (`/share`, `/view`) giữ nguyên như [DESIGN.md](DESIGN.md). Voice là một nhánh giai đoạn mới (V0–V5 trong [ROADMAP.md](ROADMAP.md)); text chat làm sau, chỉ phác thảo ở §12.

**Mục lục:** 0. Tóm tắt · 1. Scope · 2. Functional requirements · 3. Non-functional requirements · 4. Back-of-envelope · 5. Kiến trúc · 6. Giao diện · 7. Protocol · 8. Quyết định & trade-off · 9. Failure modes · 10. Rủi ro cần kiểm chứng trước · 11. Các giai đoạn · 12. Sau này: text chat · 13. Còn Rust thì sao? · 14. Câu hỏi còn mở

---

## 0. Tóm tắt

- **Mục tiêu:** 2 người nói chuyện (bạn và một người bạn), tối đa **khoảng 5**. Đăng nhập bằng username và password. Giao diện giống Discord: thanh server bên trái, các kênh đàm thoại trong server, avatar tròn sáng viền khi ai đó nói, và panel dưới cùng có share màn hình, ngắt kết nối, bật/tắt mic, bật/tắt tai nghe, setting (thiết bị vào/ra, khử ồn).
- **Không tạo app riêng.** Chung repo, chung process Spring Boot, chung WebSocket `/ws`, chung app Angular, chung Cloudflare Tunnel và `start.bat`. Voice là **module riêng** (package `auth` và `voice` trong Java, thư mục `auth/` và `voice/` trong Angular) và **khái niệm riêng** (`VoiceChannel`, không phải `Room`). Lý do: dùng lại tunnel, ICE/TURN credential, rate limit, keepalive, logic reconnect; cùng origin nên không có CORS (D7); một process để bật/tắt.
- **Tài khoản nằm trong file config, không dùng database:** `secrets.properties` liệt kê `username → BCrypt hash`. Bạn tự thêm bạn bè bằng tay; không có trang đăng ký. Đăng nhập xong server đặt một session cookie HttpOnly có chữ ký, sống qua cả lúc server restart.
- **Media:** WebRTC P2P full mesh, chỉ audio (Opus). Mỗi cặp thành viên có một `RTCPeerConnection` riêng. Server vẫn chỉ làm signaling.
- **Chất lượng âm thanh nhờ trình duyệt:** Chrome có sẵn khử echo (AEC), khử ồn (NS), tự cân âm lượng (AGC). Không tự viết gì cho tới khi số đo cho thấy không đủ.
- **Input mode giống Discord:** mặc định là Voice Activity (mic chỉ truyền khi âm lượng vượt ngưỡng nhạy), hoặc bật công tắc **Push to Talk** trong setting, có gán phím và độ trễ khi nhả.
- **Share màn hình giống Discord ("Go Live"):** thành viên nào trong voice channel cũng Go Live được; người khác thấy badge LIVE màu đỏ và **tự chọn** bấm "Watch Stream" để xem stream ngay trong trang voice. Nhiều người có thể live cùng lúc. Trang `/share` và `/view` vẫn chạy y như cũ cho khách không có tài khoản. Ở V1, nút "Share màn hình" chỉ mở `/share` trong tab mới; tới V4 mới có Go Live.
- **Chỉ chạy khi máy bạn bật**, giống share màn hình: muốn gọi bạn bè thì bật `start.bat`. Bạn bè vào qua **named Cloudflare Tunnel trên domain riêng của bạn** (`signaling.public-url`), không phải link `trycloudflare.com` ngẫu nhiên. Domain cố định chính là thứ làm đăng nhập chạy được: session cookie thuộc về một domain, nên nếu mỗi lần bật lại ra domain quick tunnel mới thì lần nào mọi người cũng bị đăng xuất. Không cần VPS.
- **Trong lúc làm voice,** một bản đóng băng của app hiện tại (`main`) chạy từ thư mục riêng, để share màn hình vẫn dùng được (xem [ROADMAP.md](ROADMAP.md#voice-channel-giai-đoạn-v0v5)).

---

## 1. Scope

| | Voice MVP (V0–V3) | Voice V2 (V4–V5) | Later (chỉ khi có nỗi đau thật) |
|---|---|---|---|
| Số người mỗi channel | **2**, rồi **tối đa 5** (`voice.max-members`, mặc định 6) | Như cũ | > 6 → SFU (LiveKit) |
| Server & channel | **`servers → channels` cố định trong config**; model cho phép nhiều server, UI bắt đầu với một | + số người mỗi channel ở sidebar | Tạo từ UI → cần DB |
| Tài khoản | **Username + password, tài khoản trong `secrets.properties` (BCrypt)**, session cookie có chữ ký | Như cũ | Đăng ký, đổi mật khẩu, upload avatar → DB (cùng chat) |
| Tên hiển thị | Dùng username (V1a–V4) | **Tên hiển thị tự sửa** trong setting, lưu phía server trong một file JSON nhỏ (V5) | Chuyển vào DB cùng chat |
| Avatar | Chữ cái đầu trên nền màu suy ra từ username, viền xanh khi nói | Như cũ | Ảnh upload |
| Điều khiển | Mute, deafen, ngắt kết nối, chọn mic/loa, bật tắt AEC/NS/AGC, thanh đo mic | Volume từng người (0–400 %), tiếng báo vào/ra, phím tắt mute/deafen | |
| Input mode | Mở mic (V1b) → **Voice Activity có độ nhạy** hoặc công tắc **Push to Talk** (V2) | Như cũ | Push to Talk khi tab **không** được focus (cần app native: trình duyệt không thể bắt phím toàn hệ thống) |
| Khử ồn | Có sẵn của Chrome | Như cũ | RNNoise (WASM trong AudioWorklet) nếu NS có sẵn trượt bài test thật |
| Share màn hình | "Share màn hình" mở `/share` trong tab mới (như hiện tại) | **Go Live giống Discord:** ai cũng live được, nhiều người live cùng lúc, tự chọn "Watch Stream", tối đa 3 người xem mỗi stream ở chất lượng cao | > 3 người xem mỗi stream hoặc người xem tự chọn chất lượng → SFU + simulcast · ảnh xem trước của stream |
| Hồi phục | F5 thì bấm một lần để vào lại | Tự hồi phục như GĐ6 | |
| Lưu trữ | Không (chỉ file config) | + một file JSON cho tên hiển thị (V5, VD18) | DB xuất hiện cùng text chat (§12) |

**Chưa làm:** text chat, camera, ghi âm, nhắn riêng (DM), role/quyền, app điện thoại, voice chạy 24/7 khi máy bạn tắt.

---

## 2. Functional requirements

- **Người dùng có thể:** đăng nhập bằng username + password · vẫn đăng nhập sau khi F5 và sau khi server restart (30 ngày) · đăng xuất.
- **Thành viên có thể:** thấy thanh server, các kênh đàm thoại của server và ai đang ở kênh nào (kể cả trước khi vào) · bấm vào kênh để vào, bấm Ngắt kết nối để rời · bật/tắt mic · deafen/undeafen (deafen tự tắt mic, undeafen trả mic về trạng thái trước, giống Discord) · chọn mic và thiết bị phát · bật/tắt khử echo, khử ồn, tự cân âm lượng · thử mic bằng thanh đo · thấy ai đang mute/deafen/đang nói (avatar tròn sáng viền) · chỉnh volume từng người (V2).
- **Input mode (V2), giống Discord:** **Voice Activity** (mặc định): mic chỉ truyền khi âm lượng vượt độ nhạy, hoặc "tự động xác định", hoặc chỉnh bằng thanh trượt cạnh thanh đo trực tiếp. **Push to Talk** (một công tắc): mic chỉ truyền khi đang giữ phím đã gán (mặc định: phím backquote `` ` ``, đổi được), có độ trễ khi nhả (mặc định 20 ms, thanh trượt 0–2000 ms). Chỉ chạy khi tab app đang được focus.
- **Go Live (V4), giống Discord:** thành viên trong voice channel bấm 🖥 Share màn hình, chọn màn hình/cửa sổ/tab, chọn chất lượng (độ phân giải × fps, chế độ Game/Chữ) và xem **preview** trước khi live · người khác thấy badge **LIVE** màu đỏ cạnh người đó và nút **Watch Stream** trên ô của họ · xem là tự chọn, stream hiện lớn ngay trong trang voice (fullscreen, volume stream tách riêng với volume giọng nói của người đó, stats) · **Stop Watching** để quay lại lưới avatar · người stream thấy ai đang xem (👁 số người + tên) và đổi chất lượng hoặc dừng bất cứ lúc nào · nhiều người live cùng lúc được; mỗi người xem chỉ xem một stream một lúc.
- **Tên hiển thị (V5):** mỗi người tự đặt tên hiển thị trong setting; tên hiện ở mọi nơi, rê chuột vào thì thấy username để không ai giả danh được người khác.
- **Hệ thống:** nối mỗi thành viên với mọi thành viên khác · hiện trạng thái kết nối từng người (đang nối / đã nối / đang nối lại / lỗi) · âm thanh vẫn chạy khi signaling server restart · nhớ setting thiết bị và âm thanh theo trình duyệt.
- **Không đổi:** khách vẫn xem share màn hình bằng `/view/{code}` và password chung cho người xem, không cần tài khoản.

---

## 3. Non-functional requirements (8 chữ Đ)

| Đ | Yêu cầu | Hệ quả |
|---|---|---|
| Đo | **Miệng tới tai < 200 ms** một chiều (< 150 ms là "tốt" cho hội thoại, > 400 ms người ta bắt đầu nói đè nhau). Âm thanh bị "vá" (concealed) < 2 %, mất gói < 1 % | Stats từng peer từ `getStats()`: RTT, `jitterBufferDelay`, `concealedSamples`, `packetsLost` |
| Đo | Gọi 2 người dùng **loa ngoài** (không tai nghe) mà không nghe echo | AEC bật mặc định; spike V0 đo cái này |
| Đọc | Tài khoản: ghi bằng tay, hiếm; đọc mỗi lần đăng nhập và mỗi lần mở WebSocket. Danh sách thành viên: ghi khi vào/ra/mute, mọi người đọc. Mức âm lượng: 50 lần/giây mỗi người | Tài khoản trong file config; trạng thái thành viên đi qua server; **chỉ báo đang nói tính tại máy**, không bao giờ gửi qua server |
| Đợi | Đăng nhập < 1 s (BCrypt ~100 ms). Bấm vào kênh → nghe được người khác < 2 s. Mute có hiệu lực ngay | Trickle ICE; mute = `track.enabled = false` (không renegotiate) |
| Đúp | Cùng user mở 2 tab → tab mới thắng. Vào 2 lần → vẫn 1 membership. Tin signaling tới trễ hoặc lặp không gây hại | Danh tính = username, `voice-join` idempotent, `gen` theo từng cặp |
| Đổ | Server chết → vẫn nói chuyện tiếp **và không ai bị đăng xuất**. Mạng một người chập chờn → người đó tự nối lại, người khác không bị ảnh hưởng. Rút tai nghe USB → chuyển về thiết bị mặc định | Session token có chữ ký, không lưu trạng thái; server không nằm trên đường media; ICE restart theo cặp; xử lý `devicechange` |
| Đợi | Push to Talk: nhấn phím → truyền trong vòng một frame âm thanh (20 ms) | PTT chỉ đổi `track.enabled`, không đụng tới peer connection |
| Đông | Hôm nay 5 người, có thể 10 người một ngày nào đó. Một stream mà mọi người còn lại trong channel 5 người cùng xem = 4 người xem | Mesh chạy tốt tới ~6 với audio (VD2). Video thì khác: mỗi người xem tốn thêm một lần **encode** của người stream, nên xem là tự chọn và giới hạn 3 người mỗi stream (VD17) |
| Đúng | "Tối đa N người" vẫn đúng khi vào cùng lúc. Mọi người thấy cùng một danh sách thành viên **sau một chút** (trong 1 giây). Tài khoản bị xoá mất quyền ở lần kết nối kế tiếp | Join atomic; một snapshot cho cả phản hồi join và tin broadcast; kiểm tra tài khoản mỗi lần handshake |
| Đơn giản | Vài người bạn, máy ở nhà | Không DB, không Keycloak, không SFU, không DSP tự viết, không thêm process |

---

## 4. Back-of-envelope

| Mục | Phép tính | Kết quả |
|---|---|---|
| Một luồng voice trên đường truyền | Opus mono ~32 kbps + header (IP/UDP/RTP/SRTP ≈ 60 B × 50 gói/s ≈ 24 kbps) | **~56 kbps** |
| Upload mỗi người, 5 người | 4 peer × 56 kbps | **~0.22 Mbps** (0.3 % của 64 Mbps download người xem) |
| Số peer connection | n(n−1)/2 | 2 người: **1** · 5 người: **10** tổng, mỗi người 4 |
| Encode Opus trong mesh | Chrome encode một lần cho mỗi sender → mỗi người 4 lần | Mỗi lần ≈ 1–2 % một core: không đáng kể |
| TURN nếu một bạn dùng 5G | 4 luồng × 56 kbps × 2 chiều × 3 giờ | **~0.6 GB**: không đáng kể so với video |
| Signaling mỗi lần vào (5 người) | 4 offer + 4 answer + ~40 candidate, mỗi tin vài KB | < 100 KB, QPS ≈ 0 |
| Đăng nhập | BCrypt cost 10 ≈ 50–100 ms CPU mỗi lần thử | Ổn cho vài người bạn; cũng là lý do phải rate limit (CPU chính là chỗ bị tấn công) |
| Tài khoản | ~10 dòng trong file config | Không cần database |
| Ngân sách độ trễ | thu âm 10 + frame Opus 20 + mạng 20–40 + jitter buffer 40–80 + phát 20 | **~110–170 ms** → nằm trong < 200 ms |
| Go Live từ máy bạn, 3 người xem ở 1440p60 | 3 × ~15 Mbps upload, 3 lần encode | 45 trên 423 Mbps upload (~11 %); **3 lần encode phần cứng 1440p60 mới là giới hạn thật**, đo ở V4 |
| Go Live từ máy bạn bè | upload của họ chưa biết cho tới khi đo (speed test, như GĐ0) | 1080p60 × 2 người xem ≈ 20 Mbps: preset của người stream phải giới hạn theo upload **của họ**, đo chứ không đoán |
| Hai người cùng live, bạn xem một | bạn download 1 stream (~15 Mbps) | Ổn: người xem chỉ nhận cái mình chọn xem |

**Kết luận:** voice nhẹ hơn luồng video 1440p khoảng 300 lần. Mạng và CPU không phải rủi ro. Rủi ro nằm ở **echo**, **NAT trên mạng di động**, **làm đúng signaling mesh** (glare, tin cũ, race) và **làm đúng auth** (cookie + WebSocket).

**Vì sao mesh dừng ở ~6:** mỗi người encode và upload một lần cho mỗi peer, và số kết nối tăng theo n². 10 người là mỗi người 9 lần encode, 9 phiên ICE, tổng 45 kết nối. Audio vẫn chạy được, nhưng điện thoại và mạng yếu đều phải gánh; SFU biến nó thành mỗi người chỉ upload 1 luồng.

---

## 5. Kiến trúc

```mermaid
flowchart LR
    subgraph HOME["🏠 Máy bạn (Windows)"]
        direction TB
        B["Spring Boot 127.0.0.1:47080<br/>• /api/login · /api/me · /api/logout<br/>• /ws signaling (room + <b>voice channel</b>)<br/>• RoomRegistry · <b>VoiceRegistry</b> (in-memory)<br/>• <b>AccountStore</b> (config) · TURN credential"]
        T["cloudflared"]
        T -- "HTTP / WS" --> B
        A["Chrome: bạn (Angular /app)"]
    end
    CF["☁️ Cloudflare"]
    F1["Chrome: bạn 1"]
    F2["Chrome: bạn 2"]
    TURN["Cloudflare TURN<br/>(tuỳ chọn)"]

    T <-. "tunnel đi ra" .-> CF
    A -- "HTTPS + WSS (control plane)" --> CF
    F1 -- "HTTPS + WSS" --> CF
    F2 -- "HTTPS + WSS" --> CF
    A <== "🎙️ Opus P2P" ==> F1
    A <== "🎙️ Opus P2P" ==> F2
    F1 <== "🎙️ Opus P2P" ==> F2
    F2 -.-> TURN
```

Mỗi cặp nói chuyện trực tiếp (mũi tên đậm). Server kiểm tra bạn là ai, biết ai đang ở channel nào, và chuyển offer, answer, ICE candidate giữa các thành viên, y như share màn hình.

### Phía server: package `auth`

- `AccountStore`: đọc `voice.users.<username>=<BCrypt hash>` từ `secrets.properties` lúc khởi động. Username: 2–20 ký tự, `[a-z0-9_]`, kiểm tra lúc khởi động (dòng sai thì app dừng và báo rõ).
- `POST /api/login {username, password}` → rate limit theo IP (cùng ý tưởng `PasswordGate`: sai 10 lần trong 1 phút → khoá 5 phút) → kiểm tra BCrypt. Username không tồn tại vẫn được so với một hash giả, để thời gian phản hồi không tiết lộ username nào có thật. Thành công → `Set-Cookie: session=<token>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=30 ngày`.
- **Session token = `base64url(username . expiresAt) . HMAC-SHA256(secret)`** (VD13). Không lưu trạng thái: server không giữ bảng session, nên restart không làm ai bị đăng xuất. So chữ ký bằng `MessageDigest.isEqual`. Tài khoản vẫn phải còn trong `AccountStore` (xoá dòng = thu hồi user đó). Đổi `voice.session-secret` = đăng xuất tất cả mọi người.
- `GET /api/me` → `{username}` hoặc 401 (route guard của Angular dùng). `POST /api/logout` → xoá cookie.
- **Handshake interceptor cho WebSocket:** đọc cookie lúc upgrade `/ws`. Hợp lệ → gắn username vào session. Không có cookie → vẫn cho vào (khách xem `/view`), nhưng mọi tin `voice-*` bị từ chối với `AUTH_REQUIRED`. **Kiểm tra Origin** sẵn có giờ trở nên bắt buộc: cookie tự đi kèm, nên thiếu nó thì một trang web khác có thể mở WebSocket dưới tên bạn (cross-site WebSocket hijacking).
- Công cụ tạo hash: `scripts/add-user.ps1` hỏi username và password (gõ không hiện chữ) rồi in ra dòng để dán vào `secrets.properties`. Password không bao giờ nằm trong repo hay log.

### Phía server: package `voice`

- Config: `voice.servers[0].id=home`, `.name=…`, `voice.servers[0].channels[0].id=general`, `.channels[0].name=General` (tên có dấu viết dạng `\uXXXX`, vì file `.properties` được đọc theo ISO-8859-1). Id kênh **duy nhất trên mọi server** (`[a-z0-9_-]{1,32}`, kiểm tra lúc khởi động), nên `voice-join` chỉ cần id kênh.
- `VoiceChannel`: `id`, `name`, `members: Map<username, Member>`. `Member` = `session`, `muted`, `deafened`, `joinedAt`, `connected` (false trong thời gian chờ).
- Interface `VoiceRegistry` + `InMemoryVoiceRegistry`, cùng pattern với `RoomRegistry` (D3). Channel lấy từ config, nên **restart xong là có lại** mà không ai phải tạo lại. Mỗi username chỉ ở một voice channel (vào kênh khác thì tự rời kênh cũ).
- `SignalingHandler` chuyển các type `voice-*` sang `VoiceHandler`; offer/answer/candidate giữa thành viên dùng cùng luật relay (server không đọc `data`, chỉ kiểm tra người gửi và người nhận ở cùng channel).
- Khi WebSocket đóng: đánh dấu thành viên `connected: false`, xoá sau **20 s chờ**, để một lần chập mạng không làm mọi người phá peer connection (cùng ý tưởng với `room-grace`).
- **Stream (V4):** `VoiceChannel.streams: Map<streamer, Stream>`; `Stream` = `watchers: Set<username>`, `startedAt`. "Watch" kiểm tra giới hạn và thêm người xem trong một bước atomic (giống "tối đa viewer" ở GĐ2). Người stream rời channel hoặc mất kết nối quá thời gian chờ thì stream kết thúc.

### Phía client (Angular)

- Route: `/login`, `/app` và `/app/:serverId` (có guard: chưa đăng nhập → `/login`), `''` → `/app`. `/share` và `/view/:code` không đổi.
- `AuthService` (`/api/me`, đăng nhập, đăng xuất), `authGuard`.
- `VoiceService` (một cái mỗi tab): mic stream, danh sách thành viên, một `PeerLink` cho mỗi thành viên khác (dùng lại `webrtc.ts`: hàng đợi ICE, `gen`).
- `AudioSettingsService`: thiết bị, AEC/NS/AGC, volume từng người, lưu trong localStorage theo trình duyệt.
- `SpeakingDetector`: mức mic của mình (AnalyserNode) và của người khác (`getSynchronizationSources`), hỏi ~10 lần/giây, có ngưỡng + giữ 250 ms.
- `InputModeController` (V2): quyết định mic có truyền hay không. `transmitting = !muted && !deafened && (pushToTalk ? keyHeld || inReleaseDelay : level > sensitivity || inHangTime)` rồi ghi vào `track.enabled`. Voice Activity giữ thêm ~300 ms để không cắt cuối câu. PTT nghe `keydown`/`keyup` trên trang và **tự nhả khi `blur`/`visibilitychange`** (nếu không, nhả phím lúc đang ở cửa sổ khác sẽ làm mic kẹt ở trạng thái mở).
- `StreamService` (V4): thu màn hình + chất lượng + preview dùng lại từ trang Share (tách ra thành code dùng chung), mỗi người xem một `RTCPeerConnection` chỉ gửi (tách riêng với voice, VD6), panel stats sẵn có; phía xem dùng lại `LivePlayer` (fullscreen, volume 0–400 %, stats).

### Đường đi âm thanh ở client

```mermaid
flowchart LR
    MIC["🎙️ Mic<br/>getUserMedia(deviceId,<br/>echoCancellation, noiseSuppression,<br/>autoGainControl, channelCount: 1)"]
    TR["Audio track<br/>mute = track.enabled=false"]
    METER["AnalyserNode<br/>(thanh đo mic,<br/>viền 'đang nói' của mình)"]
    S1["sender → peer A"]
    S2["sender → peer B"]
    MIC --> TR
    TR --> METER
    TR --> S1
    TR --> S2
    R1["receiver ← peer A"] --> G1["&lt;audio&gt; (muted, vẫn gắn)<br/>+ GainNode từng người"]
    R2["receiver ← peer B"] --> G2["GainNode từng người"]
    G1 --> OUT["AudioContext.setSinkId(loa)<br/>deafen = suspend / gain 0"]
    G2 --> OUT
```

- **Một mic track dùng chung cho mọi sender.** Đổi mic = `getUserMedia` mới + `sender.replaceTrack()` trên mọi peer: không renegotiate, không ai nhận ra.
- **Mute** = `track.enabled = false`: Opus gửi frame im lặng, gần như không tốn gì. Có hiệu lực ngay, không renegotiate.
- **Deafen** = đưa âm thanh người khác về gain 0 (hoặc suspend `AudioContext`) **và** tắt mic.
- **Thiết bị phát** = `AudioContext.setSinkId()` (hoặc `HTMLMediaElement.setSinkId()` nếu không dùng Web Audio).
- **Volume từng người trên 100 %** dùng lại chuỗi gain → compressor → limiter của player share màn hình (DESIGN §1).
- **Chỉ báo người khác đang nói** = `receiver.getSynchronizationSources()[0].audioLevel`, hỏi **tại máy**. Không gì đi qua server.

---

## 6. Giao diện

Component Angular thuần và CSS grid, theme tối gần giống Discord. Chưa dùng thư viện UI cho tới khi một component thật sự khó tự làm (ứng viên đầu tiên: `Dialog` của Angular CDK, cho hộp setting).

```
┌────┬────────────────────────┬──────────────────────────────────────┐
│ 🏠 │ Server nhà          ▾  │ 🔊 General                           │
│    │ ▾ KÊNH ĐÀM THOẠI       │                                      │
│ ＋ │ 🔊 General             │     ╭───╮      ╭─────────────╮       │
│    │    (A) an   🔴LIVE     │     │ T │      │  A  🔴 LIVE │       │
│    │    (B) binh   🔇       │     ╰───╯      │ 👁 2         │       │
│    │    (T) tui             │      tui       │[Watch Stream]│       │
│    │ 🔊 Game                │                ╰─────────────╯       │
│    │                        │   ╭───╮  viền xanh = đang nói        │
│    │                        │   │ B │  binh 🔇                     │
│    │                        │   ╰───╯                              │
│    ├────────────────────────┤                                      │
│    │ ● Đã kết nối voice     │                                      │
│    │   General · 42 ms      │                                      │
│    │   [🖥 Share] [📞 Rời]   │                                      │
│    ├────────────────────────┤                                      │
│    │ (T) tui     🎙  🎧  ⚙  │                                      │
└────┴────────────────────────┴──────────────────────────────────────┘
```

| Component | Nội dung |
|---|---|
| `ServerRail` | Mỗi server một icon tròn (hiện tại một cái). Nút "＋" chưa hoạt động cho tới khi tạo được server (cần DB) |
| `ChannelSidebar` | Tên server, nhóm "Kênh đàm thoại", mỗi kênh liệt kê thành viên bên dưới (avatar nhỏ, icon mute/deafen). Bấm vào kênh = vào kênh |
| `VoiceStage` | Avatar lớn của các thành viên trong kênh bạn đang ở, kèm tên, badge mute/deafen, trạng thái kết nối (mờ đi khi đang nối lại) |
| `VoiceConnectedPanel` | Chỉ hiện khi đang ở trong kênh: tên kênh, ping (RTT từ `getStats`), 🖥 Share màn hình, 📞 Ngắt kết nối |
| `UserPanel` | Avatar + username của bạn, 🎙 bật/tắt mic, 🎧 bật/tắt tai nghe (gạch đỏ khi tắt), ⚙ setting |
| `SettingsDialog` | **Voice & Video:** mic, thiết bị phát, thanh đo mic, công tắc khử echo / khử ồn / tự cân âm lượng, cảnh báo khi tắt AEC. **Input Mode** (V2): công tắc **Push to Talk** (tắt = Voice Activity, như Discord); với Voice Activity: công tắc "Tự động xác định độ nhạy" + thanh trượt độ nhạy vẽ đè lên thanh đo trực tiếp; với Push to Talk: gán phím ("Ghi phím") và thanh trượt độ trễ khi nhả, kèm ghi chú chỉ chạy khi tab đang được focus. **Tài khoản:** username, tên hiển thị (V5), đăng xuất |
| `StreamTile` (V4) | Thành viên đang live: ô lớn hơn, badge **LIVE** đỏ, 👁 số người xem, nút **Watch Stream** (bị khoá và hiện "Stream đã đầy" khi đạt giới hạn) |
| `GoLiveDialog` (V4) | Sau hộp chọn màn hình của trình duyệt: chất lượng (độ phân giải × fps, chế độ Game/Chữ, codec trong mục "nâng cao"), **preview**, rồi **Go Live**. Dùng lại setting của trang Share |
| `StreamView` (V4) | Stream đang xem, hiện lớn ngay trong trang voice: `LivePlayer` (fullscreen, volume stream, stats), **Stop Watching**. Với người stream: preview của mình, tên người đang xem, đổi chất lượng, **Stop Streaming** |
| `Avatar` | Hình tròn có chữ cái đầu, màu nền lấy từ bảng màu cố định theo hash của username (ở đâu cũng cùng màu). **Đang nói:** viền xanh 2–3 px + glow nhẹ, hiện khi mức âm vượt ngưỡng và giữ thêm 250 ms sau khi tụt xuống (không nhấp nháy). Người đang mute không bao giờ sáng viền |

---

## 7. Protocol

### HTTP (mới: các REST endpoint đầu tiên của app)

| Method & path | Body / phản hồi | Ghi chú |
|---|---|---|
| `POST /api/login` | `{username, password}` → 204 + `Set-Cookie`, hoặc 401 / 429 | Rate limit theo IP. Sai username hay sai password đều trả cùng một lỗi |
| `GET /api/me` | → `{username, displayName, admin}` hoặc 401 | Route guard. `displayName` là null khi chưa đặt (V5); `admin` lấy từ `voice.admins` |
| `POST /api/logout` | → 204, xoá cookie | |
| `PUT /api/me/display-name` | `{displayName}` → 204, hoặc 400 | V5. 1–32 ký tự, không ký tự điều khiển; mọi người nhận `voice-servers` mới |

Mọi phản hồi `/api/*` có `Cache-Control: no-store`. Các POST `/api/*` phải có cùng `Origin` như WebSocket.

### WebSocket `/ws` (phần thêm)

Mọi tin đi qua `/ws` hiện có, cùng luật (JSON, tối đa 64 KB, kiểm tra Origin, ping/pong). Type mới có tiền tố `voice-` để sau này thêm `chat-`. Danh tính lấy từ session cookie, **không bao giờ lấy từ tin nhắn**.

| type | Chiều | Payload | Ghi chú |
|---|---|---|---|
| `voice-servers` | C → B | – | Cần đăng nhập. Đăng ký session này nhận cập nhật danh sách thành viên |
| `voice-servers` | B → C | `servers: [{id, name, channels: [{id, name, members: [{username, muted, deafened, connected, live, watchers}]}]}]` | Gửi làm phản hồi, và gửi lại mỗi khi thành viên, trạng thái mute hoặc trạng thái live thay đổi. `live`/`watchers` có từ V4 |
| `voice-join` | C → B | `channel`, `connected` | Idempotent. `connected: true` = tôi vẫn còn peer connection chạy được (nối lại sau khi chập). Vào kênh khác thì rời kênh hiện tại |
| `voice-joined` | B → C | `channel`, `members` (snapshot **không gồm** mình), `iceServers` | Mình **gửi offer cho mọi người trong danh sách này** (VD5) |
| `voice-member-joined` | B → channel | `username`, `muted`, `deafened`, `connected` | Người cũ **chờ** offer của người mới |
| `voice-member-left` | B → channel | `username` | Đóng peer connection đó |
| `voice-state` | C → B → channel | `muted`, `deafened` | Server lưu và broadcast. Không dùng cho "đang nói" (tính tại máy) |
| `voice-leave` | C → B | – | Như đóng WebSocket, nhưng không có thời gian chờ |
| `voice-stream-start` | C → B | – | V4. Chỉ thành viên của channel. Idempotent. Mọi người nhận `voice-servers` mới (badge LIVE). Có tiền tố `voice-` để không bao giờ đụng với `stream-started` của Room |
| `voice-stream-stop` | C → B | – | V4. Kết thúc stream; người xem nhận `voice-stream-ended` |
| `voice-stream-watch` | C → B | `streamer`, `view`? | V4. Kiểm tra giới hạn atomic (`voice.max-stream-watchers`, mặc định 3) → `STREAM_FULL`, hoặc người stream nhận `voice-stream-watcher-joined`. Người stream đang trong thời gian chờ (`connected:false`) không nhận người xem mới → `NOT_LIVE` (không ai gửi offer được); người đang xem vẫn xem tiếp. Xem stream khác thì tự bỏ stream trước. `voice-joined.members[]` cũng có `live`/`watchers` |
| `voice-stream-view` | C → B | `streamer`, `view` | A1. Đổi chất lượng mình xin từ stream đang xem. Không đang xem đúng người đó (kiểm tra atomic) thì bỏ qua im lặng. `view = {maxShortSide, maxFps, paused, mobile}`: `maxShortSide` 0 hoặc 144–4320, `maxFps` 0 hoặc 5–120 (0 = gốc), số ngoài khoảng bị kẹp lại, sai kiểu → `BAD_MESSAGE`. Chỉ chuyển tiếp đúng 4 field này; server không lưu gì |
| `voice-stream-unwatch` | C → B | `streamer` | V4. Người stream nhận `voice-stream-watcher-left` và đóng kết nối đó |
| `voice-stream-watcher-joined` / `voice-stream-watcher-left` | B → người stream | `username`, `view`? | V4. **Người stream gửi offer** cho người xem mới (ai sở hữu track thì offer, như D8) |
| `voice-stream-watcher-view` | B → người stream | `username`, `view` | A1. Người stream chỉ áp lên **sender của đúng người xem đó** (`scaleResolutionDownBy` theo cạnh ngắn, `maxFramerate`, `maxBitrate`, `active`): không đàm phán lại, người khác không bị ảnh hưởng. Người xem gửi lại view sau mỗi offer gen mới, sau khi nối lại, và khi người stream quay lại |
| `voice-stream-ended` | B → người xem | `streamer` | V4. Quay lại lưới avatar |
| `voice-kick` | C → B | `username` | V5. Chỉ admin (`voice.admins`), cùng channel → `FORBIDDEN` / `NO_TARGET`. Đưa người đó ra như `voice-leave` (dọn cả stream) |
| `voice-kicked` | B → người bị kick | `by` | V5. WebSocket vẫn mở; client dừng voice và stream, được vào lại (kick, không phải ban) |
| `offer` / `answer` / `ice-candidate` | C → B: `to`, `data` | Tới nơi thành `from`, `data` | Cùng type với share màn hình. Trong channel, `to`/`from` là username. `data.gen` theo từng cặp, `data.pc` = `voice` hoặc `stream:<streamer>` để client chuyển tin tới đúng peer connection (VD6) |
| `error` | B → C | `code` | Mã mới: `AUTH_REQUIRED`, `CHANNEL_NOT_FOUND`, `CHANNEL_FULL`, `NOT_IN_CHANNEL`, `NOT_LIVE`, `STREAM_FULL` |

**Close code:** dùng lại `4001 replaced` (cùng user vào voice từ tab mới hơn: tab cũ tắt mic và peer). Mới: `4006 session expired` (cookie hết hạn hoặc tài khoản bị xoá: client chuyển về `/login`).

### Luồng vào channel (người thứ ba vào)

```mermaid
sequenceDiagram
    autonumber
    participant C as Carol (mới)
    participant B as Spring Boot
    participant A as Alice
    participant D as Bob

    Note over C,B: Upgrade WebSocket mang theo session cookie → username = carol
    C->>B: voice-join {channel: general}
    Note over B: atomic: kiểm tra max, thêm Carol,<br/>chụp snapshot [Alice, Bob]
    B-->>C: voice-joined {members: [Alice, Bob], iceServers}
    B-->>A: voice-member-joined {carol}
    B-->>D: voice-member-joined {carol}
    Note over C: đã getUserMedia từ lúc thử mic
    par Carol → Alice
        C->>B: offer {to: alice, gen: 1}
        B->>A: offer {from: carol}
        A->>B: answer {to: carol}
        B->>C: answer {from: alice}
    and Carol → Bob
        C->>B: offer {to: bob, gen: 1}
        B->>D: offer {from: carol}
        D->>B: answer {to: carol}
        B->>C: answer {from: bob}
    end
    Note over C,D: trickle ICE hai chiều cho từng cặp
    C==>>A: 🎙️ Opus (P2P)
    C==>>D: 🎙️ Opus (P2P)
```

**Luật (VD5): người mới gửi offer, người cũ trả answer.** Vì server thêm Carol và chụp snapshot trong một bước atomic, hai người vào cùng một mili-giây vẫn thống nhất: ai được thêm sau sẽ thấy người kia trong snapshot và gửi offer; người được thêm trước nhận `voice-member-joined` và chờ. Không cặp nào có hai bên cùng offer, nên không có glare.

**ICE restart** cho một cặp bị suy giảm do **người đã gửi offer ban đầu** của cặp đó làm (cùng ý "một bên cố định" như D8).

### Luồng Go Live (V4)

```mermaid
sequenceDiagram
    autonumber
    participant A as Alice (người stream)
    participant B as Spring Boot
    participant C as Carol (người xem)

    Note over A: 🖥 Share màn hình → hộp chọn của trình duyệt → chất lượng → preview
    A->>B: voice-stream-start
    B-->>C: voice-servers {alice: live, watchers: 0} → badge LIVE
    Note over C: bấm "Watch Stream"
    C->>B: voice-stream-watch {streamer: alice}
    Note over B: atomic: kiểm tra giới hạn, thêm Carol vào watchers
    B->>A: voice-stream-watcher-joined {carol}
    A->>B: offer {to: carol, data: {pc: "stream:alice", gen: 1}}
    B->>C: offer {from: alice}
    C->>B: answer {to: alice, pc: "stream:alice"}
    B->>A: answer {from: carol}
    A==>>C: 🎬 video + audio (chỉ gửi, peer connection riêng)
    Note over C: Stop Watching → voice-stream-unwatch → Alice đóng kết nối đó
```

Kết nối voice giữa Alice và Carol không bị đụng tới suốt quá trình (VD6): bắt đầu, dừng hay đổi chất lượng stream không bao giờ làm đứt cuộc nói chuyện.

---

## 8. Quyết định & trade-off

| # | Chọn | Bỏ | Vì sao |
|---|---|---|---|
| VD1 | **Chung app, chung process, module riêng** | Server/repo voice riêng | Dùng lại tunnel, TURN, rate limit, reconnect, `start.bat`. Process thứ hai cần tunnel riêng hoặc CORS. Đã chốt 2026-12-20: voice chỉ chạy khi máy bạn bật, nên không có yêu cầu 24/7 nào đáng để tách ra một server chạy suốt |
| VD2 | **P2P full mesh** | SFU (LiveKit) | 2–5 người × 56 kbps là không đáng kể. SFU cần VPS và thêm thành phần. Xem lại khi > 6 người hoặc khi share màn hình trong channel phải tới > 3 người xem |
| VD3 | **Khái niệm mới `VoiceChannel`** | Kéo giãn `Room` (1 sharer + viewer) | Room là một-nhiều, có chủ; channel là nhiều-nhiều, không có chủ. Trộn lại sẽ nhét nhánh "nếu là voice…" vào code đã test |
| VD4 | **`servers → channels` cố định trong config** | Tạo từ UI | Không có gì phải lưu, restart vẫn còn channel. Tạo server/channel từ UI cần DB, mà DB đến cùng chat |
| VD5 | **Người mới gửi offer** | "Perfect negotiation" (peer polite/impolite) | Một luật cố định cho mỗi cặp, suy ra từ thứ tự join atomic. Perfect negotiation chỉ cần khi cả hai bên renegotiate; voice không bao giờ renegotiate (VD6, VD7) |
| VD6 | **Voice và share màn hình ở hai peer connection riêng** | Một connection mỗi cặp chở cả hai | Voice không renegotiate, nên đổi codec hay bắt đầu stream không làm đứt cuộc nói chuyện. Tốn thêm một phiên ICE mỗi cặp, rẻ |
| VD7 | **Mute = `track.enabled = false`**, đổi thiết bị = `replaceTrack` | Gỡ/thêm track, hoặc `stop()` mic | Tức thì, không renegotiate. Trade-off: chỉ báo "đang dùng mic" của Chrome vẫn sáng khi mute (Discord cũng vậy) |
| VD8 | **AEC/NS/AGC có sẵn của Chrome** | RNNoise / DSP tự viết trong AudioWorklet | Miễn phí, đã được tinh chỉnh, chạy native. Chỉ thêm RNNoise nếu spike V0 cho thấy NS có sẵn không đủ (bàn phím, quạt) |
| VD9 | **Chỉ báo đang nói tính tại máy** | Server broadcast "X đang nói" | 50 lần/giây mỗi người sẽ chiếm phần lớn traffic server. Mỗi client đã nhận audio và tự đọc được mức âm lượng |
| VD10 | **Tài khoản trong `secrets.properties` (username → BCrypt hash), thêm bằng tay** | Password chung + tên hiển thị (bản nháp đầu) · DB có đăng ký · Keycloak | Có danh tính thật cho từng người (ai đang nói, kick đúng một người, tab mới thắng theo user) mà không cần database. Vài người bạn không cần trang đăng ký. Chuyển sang DB khi chat cần (§12). Thay thế "không có tài khoản" của D4, chỉ cho phần voice |
| VD11 | **Thời gian chờ thành viên 20 s** | Xoá ngay khi WebSocket đóng | Signaling của một người chập một chút không nên làm mọi người phá và dựng lại peer connection |
| VD12 | **Chưa dùng Rust** | Viết lại server hoặc client bằng Rust | Xem §13 |
| VD13 | **Session token có chữ ký HMAC, không lưu trạng thái** | Bảng session phía server (trong RAM) | GĐ6 đã làm cho việc restart server trở nên vô hình; bảng session trong RAM sẽ đăng xuất mọi người mỗi lần restart. Trade-off: không thu hồi riêng một token được, chỉ có thể xoá tài khoản hoặc đổi secret, với vài người bạn thì chấp nhận được |
| VD14 | **Cookie HttpOnly** (`Secure`, `SameSite=Strict`) | Token trong localStorage + tin `auth` | JavaScript không đọc được cookie HttpOnly, nên lỗi XSS không lấy cắp được session. Cookie tự đi kèm lúc upgrade WebSocket. Trade-off: cookie phải tính tới CSRF → `SameSite=Strict` + kiểm tra Origin sẵn có. Phụ thuộc vào **domain cố định** (named tunnel của bạn): chế độ quick tunnel ra domain mới mỗi lần bật, nên đăng nhập voice chỉ hỗ trợ khi đã đặt `signaling.public-url` |
| VD15 | **Input mode giống Discord: Voice Activity (mặc định) hoặc Push to Talk, cả hai bằng cách đổi `track.enabled`** | Luôn mở mic · chặn bằng một node Web Audio trên đường gửi | Cùng cơ chế với mute (VD7): tức thì, không renegotiate, im lặng thì không gửi gì. Trade-off: Voice Activity có thể cắt mất âm đầu tiên (không nhìn trước được), nên ngưỡng mặc định thấp và có thời gian giữ. PTT chỉ chạy khi tab được focus: trình duyệt không đọc được phím của cửa sổ khác, app desktop của Discord làm được vì là app native |
| VD16 | **Go Live nằm trong protocol voice** (`voice-stream-*`, là thành viên thì có quyền) | Dùng lại `Room` (mã phòng + password người xem) | Thành viên đã đăng nhập và ở cùng channel; thêm mã phòng và password thứ hai chỉ gây phiền và tạo thêm một nguồn sự thật. `Room`, `/share` và `/view` vẫn giữ cho khách không có tài khoản. Dùng chung code thu màn hình/chất lượng/stats/player, không dùng chung khái niệm phía server |
| VD17 | **Tự chọn xem, tối đa 3 người xem mỗi stream** (`voice.max-stream-watchers`) | Mọi người trong channel tự động nhận mọi stream | Mỗi người xem tốn thêm một lần encode và upload của người stream (P2P, không SFU). Tự chọn xem nghĩa là không ai phải trả giá cho stream không ai xem, giống Discord. Con số giới hạn đến từ giới hạn encoder ở GĐ4 và sẽ đo lại ở V4; vượt quá → SFU + simulcast (Later) |
| VD19 | **Chỉ admin khai trong config mới được kick** (`voice.admins`) | Ai cũng kick được · role lưu trong DB | Không có luật nào thì một người có thể kick người khác mãi; một danh sách nằm cùng file với tài khoản là đủ cho vài người bạn. Role đến cùng DB (§12) |
| VD18 | **Tên hiển thị lưu phía server trong một file JSON nhỏ** (V5) | Chỉ trong config (người dùng không tự sửa được) · localStorage (người khác không thấy) · DB ngay bây giờ | Giống Discord, mỗi người tự sửa tên của mình và mọi người đều thấy. File JSON ghi atomic (ghi file tạm rồi rename) là cách lưu trữ nhỏ nhất mà chạy được; chuyển vào DB cùng chat. Rê chuột thấy username để chống giả danh; màu avatar vẫn theo username |

---

## 9. Failure modes

| Lỗi | Hậu quả | Cách xử lý |
|---|---|---|
| Máy bạn tắt / chưa chạy `start.bat` | Bạn bè mở link thấy trang lỗi của Cloudflare | Đúng như dự kiến (voice chỉ bật khi cần). Báo bạn bè qua kênh chat quen thuộc khi bạn online; trang "đang offline" thân thiện trên Cloudflare để sau |
| App chạy ở chế độ quick tunnel (`-QuickTunnel`) | Domain mới → mọi session cookie mất hết, kiểm tra Origin trượt với domain thật | Đăng nhập voice yêu cầu `signaling.public-url` (named tunnel); script khởi động cảnh báo nếu có tài khoản voice mà chưa đặt nó |
| Đoán password ở `/api/login` | Chiếm tài khoản, tốn CPU cho BCrypt | Sai 10 lần mỗi phút mỗi IP → khoá 5 phút (như `PasswordGate`), cùng một lỗi cho user không tồn tại và sai password, hash giả cho user không tồn tại |
| Trang web khác mở WebSocket tới server mình (trình duyệt tự gắn cookie) | Hành động dưới tên user đang đăng nhập | Kiểm tra Origin ở `/ws` (đã có, giờ là bắt buộc) + `SameSite=Strict` |
| Bị lấy cắp session cookie | Người khác vào voice dưới tên bạn | HttpOnly (JS không đọc được), Secure (chỉ HTTPS), hết hạn sau 30 ngày; đổi `voice.session-secret` để đăng xuất tất cả |
| Tài khoản bị xoá khỏi config khi đang đăng nhập | Phải mất quyền | Kiểm tra ở mỗi lần handshake và `/api/me`; WebSocket đang mở bị đóng với `4006` sau khi reload config hoặc restart |
| Server restart | Âm thanh vẫn chạy, **không ai bị đăng xuất** | Token không lưu trạng thái; channel có lại từ config; client gửi lại `voice-join {connected: true}` và giữ peer connection |
| Không cho quyền mic / không có mic | Không nói được | Báo rõ; vẫn vào được và **nghe** (chỉ nhận) |
| Rút tai nghe USB giữa cuộc gọi | Mic track kết thúc, thiết bị phát biến mất | Nghe `devicechange` và track `ended` → chuyển về thiết bị mặc định + thông báo |
| Dùng loa ngoài thay vì tai nghe | Người khác nghe lại tiếng mình | AEC bật mặc định; setting cảnh báo nếu tắt AEC; V0 đo |
| Share màn hình kèm âm thanh hệ thống trong lúc ở voice channel | Bạn bè nghe lại giọng mình (đúng vấn đề Discord ở DESIGN §1, giờ do chính app mình gây ra) | Go Live xin Chrome `restrictOwnAudio: true` (bỏ âm thanh do chính tab này phát, nơi voice channel đang phát: bản tương đương trên trình duyệt của việc Discord loại tiến trình của chính nó). Hộp thoại hiện dòng xanh khi Chrome báo đang hoạt động và khi đó mặc định bật "gửi âm thanh"; nếu không, gửi âm thanh vẫn tắt và gợi ý share tab hoặc cho voice phát ra thiết bị không phải mặc định. ⚠️ Còn phải nghe thử bằng tai (rủi ro 3 của V0). `/share` cho khách không đổi |
| WebSocket của một người rớt | Người khác thấy "đang nối lại" | Chờ 20 s; người đó vào lại với `connected: true` |
| Một cặp lỗi (NAT), cặp khác vẫn ổn | Hai người không nghe nhau | Trạng thái từng người; ICE restart do người offer ban đầu làm; TURN nếu có cấu hình |
| Hai người vào cùng một mili-giây | Có thể glare hoặc thiếu một kết nối | Join atomic + snapshot (§7); test race như GĐ2 |
| Cùng user ở hai tab | Hai mic, echo | Tab mới thắng, tab cũ nhận `4001` và tắt hết |
| Answer/candidate tới trễ từ kết nối cũ | Có thể làm hỏng kết nối mới | `gen` theo cặp, cũ thì bỏ qua |
| F5 trang | Chrome chặn tự phát âm thanh khi chưa có thao tác người dùng (autoplay policy) | Vào lại cần bấm một lần ("Bấm để vào lại"); cú bấm đó cũng mở khoá âm thanh |
| Tab chạy nền | Timer bị giảm tốc | Âm thanh vẫn chạy; chỉ vòng lặp stats/đang nói chậm lại, chấp nhận được |
| Nhả phím Push to Talk trong lúc cửa sổ khác đang focus | `keyup` không bao giờ tới → mic kẹt ở trạng thái mở | Tự nhả khi `blur` và `visibilitychange`; icon 🎙 hiện "đang truyền" để thấy rõ |
| Push to Talk gán vào phím cũng dùng để gõ chữ (vd một chữ cái) | Gõ vào ô nhập liệu cũng truyền tiếng | Bỏ qua PTT khi đang focus vào ô nhập liệu; phím mặc định là backquote |
| Ngưỡng Voice Activity quá cao / quá thấp | Mất chữ đầu câu / truyền cả tiếng ồn | Thanh đo trực tiếp có vạch ngưỡng trong setting; mặc định là "tự động xác định" |
| Người thứ 4 bấm Watch Stream | Encoder của người stream quá tải, stream của mọi người đều xấu đi | `STREAM_FULL`, nút hiện "Stream đã đầy" (VD17) |
| Người stream rời channel hoặc tab chết | Người xem nhìn một khung hình đứng im | Server kết thúc stream (`voice-stream-ended`) khi rời hoặc sau thời gian chờ; track `ended` phía người stream gửi `voice-stream-stop` |
| Hai người cùng live trên mạng upload yếu | Cả hai stream đều xấu đi | Congestion control hạ bitrate; preset chất lượng giới hạn theo upload đã đo của người stream; panel stats hiện `qualityLimitationReason` |
| File tên hiển thị hỏng giữa lúc ghi (mất điện) | Mất tên | Ghi vào file tạm rồi rename atomic; lỗi đọc file thì quay về dùng username và ghi log |

---

## 10. Rủi ro cần kiểm chứng trước

**Spike V0 (âm thanh):**
1. **Echo khi dùng loa ngoài** với AEC của Chrome: 2 tab trên 2 máy, một máy để loa ngoài. Có nghe echo không?
2. **Khử ồn có đủ tốt** với tiếng bàn phím và quạt máy bạn không: noise floor (dBFS) khi bật và tắt NS.
3. **Echo âm thanh hệ thống khi share màn hình trong lúc đang ở voice channel:** Chrome của bạn có `restrictOwnAudio` (hoặc `suppressLocalAudioPlayback`) không, và nó có loại được tiếng voice channel khỏi âm thanh bị thu không? Nếu không, bạn chấp nhận cách dự phòng nào?
4. **Độ trễ miệng tới tai:** RTT/2 + `jitterBufferDelay / jitterBufferEmittedCount` + ~50 ms cho thu/encode/phát, so với 200 ms.

**V1a (auth):**
5. ⚠️ **Cookie `Secure` trên `http://127.0.0.1`** khi chạy local: Chrome coi localhost là secure context, nhưng phải kiểm tra trên máy thật; nếu không được thì cho cờ này cấu hình được, chỉ dùng khi chạy local.

**V4 (Go Live):**
6. **Card RX 9070 XT của bạn chạy được bao nhiêu lần encode 1440p60 / 1080p60 cùng lúc qua Chrome** trước khi `qualityLimitationReason` chuyển sang `cpu` hoặc fps tụt? Con số này quyết định `max-stream-watchers` mặc định (3 là con số đoán từ GĐ4).
7. **Upload của bạn bè:** mỗi người chạy một lần speed test trước khi live, để giới hạn preset của họ.

Mỗi câu trả lời có thể đổi design: (1) hoặc (2) trượt → RNNoise hoặc "khuyên dùng tai nghe"; (3) trượt → quyết định V4 xử lý âm thanh stream thế nào; (5) trượt → thêm setting cookie chỉ cho môi trường dev; (6) dưới 3 → giới hạn thấp hơn hoặc hạ chất lượng theo số người xem.

---

## 11. Các giai đoạn

Chi tiết Làm gì / Review gì / Học sâu / Tự phá / Xong khi: [ROADMAP.md](ROADMAP.md#voice-channel-giai-đoạn-v0v5).

| Giai đoạn | Kết quả |
|---|---|
| **V0** Spike | 2 tab, rồi 2 máy, dùng nguyên protocol Room không sửa; trả lời rủi ro 1–4 ở §10 |
| **V1a** Đăng nhập + khung giao diện | Tài khoản trong config, `/api/login`, cookie có chữ ký, auth lúc handshake WebSocket, trang `/login`, layout kiểu Discord với kênh cố định và hộp setting, **chưa có âm thanh** |
| **V1b** Voice 1-1 | `voice-join`, 2 người trong khung giao diện, mở mic kèm mute/deafen/ngắt kết nối, chọn thiết bị, AEC/NS/AGC, thử mic, viền đang nói, nút Share mở `/share` |
| **V2** Tối đa 5 người + input mode | Mesh, người mới offer, danh sách thành viên cập nhật trực tiếp, volume từng người, **Voice Activity / Push to Talk** giống Discord |
| **V3** Tự hồi phục | Thời gian chờ, vào lại với `connected: true`, ICE restart theo cặp, test restart server |
| **V4** Go Live giống Discord | Ai cũng live được (hộp chọn, chất lượng, preview), badge LIVE, tự chọn Watch Stream ngay trong trang voice, nhiều người live cùng lúc, giới hạn người xem mỗi stream |
| **V5** Hoàn thiện | Tên hiển thị tự sửa, số người mỗi kênh, tiếng báo vào/ra, phím tắt mute/deafen, stats từng peer, Kick |

---

## 12. Sau này: text chat (chỉ phác thảo)

Chat sẽ thay đổi những gì, để quyết định hôm nay không chặn đường:

- **Lần đầu cần lưu trữ thật:** lịch sử phải sống qua restart → database đầu tiên (SQLite hoặc Postgres). Tài khoản chuyển từ `secrets.properties` vào đó (nhập các dòng hiện có một lần); khi đó mới tạo server và channel từ UI được (VD4).
- **Đọc nhiều:** mỗi tin ghi một lần, đọc nhiều lần (cuộn lên). Phân trang theo id tin, không theo offset.
- **Gửi nhận:** tin mới qua cùng WebSocket (type `chat-*`); lịch sử qua REST (`GET /api/channels/{id}/messages?before=`), cache được.
- **Đúng:** thứ tự tin trong mỗi channel (id do server cấp), gửi idempotent (client message id) để retry không đăng hai lần.
- **Design này đã chừa đường:** tiền tố `voice-`, id server/channel là chuỗi, username làm danh tính, `VoiceRegistry` và `AccountStore` sau interface, tiền tố `/api`.

---

## 13. Còn Rust thì sao?

**Chưa cần.** Server chỉ chuyển vài KB signaling; Spring Boot gần như ngồi chơi. Client Rust native sẽ mất AEC/NS/jitter buffer của trình duyệt (phần khó nhất của voice) và bắt bạn bè cài đặt, phá vỡ "chỉ cần mở link".

Rust chỉ đáng làm khi một trong các thứ sau trở thành nỗi đau thật:
- **App desktop** để push-to-talk ngoài trình duyệt hoặc ít RAM hơn Chrome (vd Tauri, vẫn dùng WebRTC trong webview, hoặc native với `cpal` + `opus` + `webrtc-rs`).
- **SFU tự viết**, nhưng LiveKit đã có sẵn và là lựa chọn tốt hơn cho vài người bạn.

Nếu mục tiêu là học Rust, một project nhỏ riêng (vd tool đo UDP echo/độ trễ cho mạng của bạn) dạy được nhiều hơn mà không đụng vào app đang chạy tốt.

---

## 14. Câu hỏi còn mở

Không còn câu hỏi nào ở mức design. Các số đo ở §10 vẫn có thể đổi chi tiết.

Đã chốt ngày 2026-12-20: voice chỉ chạy khi máy bạn bật, qua named Cloudflare Tunnel trên domain riêng của bạn, không VPS (VD1, VD14) · tài khoản trong config (VD10) · `servers → channels` trong config (VD4) · tách V1 thành V1a/V1b · input mode giống Discord: mặc định Voice Activity, có công tắc Push to Talk (VD15) · share màn hình giống Go Live của Discord (VD16, VD17) · tên hiển thị tự sửa giống Discord (VD18).
