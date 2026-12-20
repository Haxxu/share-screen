# Cài đặt voice: tạo tài khoản và chạy lần đầu

> 🇬🇧 [English](../VOICE-SETUP.md) · 🇻🇳 **Tiếng Việt**

Voice dùng **tài khoản khai trong file config** (VOICE.md VD10): không có trang đăng ký. Bạn tạo tài khoản cho mình và cho từng người bạn, rồi gửi riêng username + mật khẩu cho họ.

---

## Bước 0: chạy đúng bản code

Voice chỉ có trên branch `feature/voice` ở `E:\Programming\Projects\screen-share`. **Bản stable** (`screen-share-stable`) **chưa có voice**.

Cả hai bản đều dùng port 47080, nên **không chạy cùng lúc được**. Tắt cửa sổ `start.bat` của bản stable trước khi chạy bản dev.

Build bản dev một lần (cần jar để tạo mật khẩu):

```powershell
cd E:\Programming\Projects\screen-share
git switch feature/voice
.\start.bat -NoTunnel -NoBrowser
```

Chờ tới khi thấy banner xanh, rồi bấm **Ctrl+C** để tắt. Lúc này đã có `signaling\target\signaling-0.0.1-SNAPSHOT.jar`.

---

## Bước 1: tạo dòng tài khoản

Chạy một lần cho **mỗi người** (bạn, bạn 1, bạn 2…):

```powershell
.\scripts\add-user.ps1
```

1. Nhập username: 2–20 ký tự, chỉ gồm `a-z`, `0-9`, `_`, chữ thường. Ví dụ `minh`, `an`, `binh_2`.
2. Nhập mật khẩu **hai lần**. Lúc gõ không hiện chữ, đó là bình thường.
3. Script in ra một dòng dạng:
   ```
   voice.users.an=$2a$10$Qx...53 ký tự...
   ```
   Copy nguyên dòng đó.

**Vì sao không lưu mật khẩu thật:** file chỉ chứa **BCrypt hash**. Lỡ ai đọc được file thì vẫn không biết mật khẩu, và mỗi lần đoán thử tốn ~100 ms CPU, nên dò hàng triệu mật khẩu là không thực tế (GLOSSARY: BCrypt).

---

## Bước 2: điền vào `signaling\secrets.properties`

Mở `E:\Programming\Projects\screen-share\signaling\secrets.properties` (file này nằm trong `.gitignore`, không bao giờ bị commit) và thêm:

```properties
# Mỗi người một dòng (dán từ bước 1)
voice.users.minh=$2a$10$....
voice.users.an=$2a$10$....

# Khoá ký cookie đăng nhập: chuỗi ngẫu nhiên, ít nhất 32 ký tự
voice.session-secret=<dán chuỗi tạo ở dưới>

# Ai được "mời ra" người khác khỏi voice (tên phải có trong voice.users)
voice.admins=minh
```

Tạo `voice.session-secret` bằng bộ sinh số ngẫu nhiên an toàn:

```powershell
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

**Vì sao cần secret:** cookie đăng nhập là `tên|hạn` kèm chữ ký HMAC tạo bằng secret này (VD13). Không có secret thì không ai giả được cookie. Nếu để trống, app tự tạo secret ngẫu nhiên mỗi lần chạy, và mỗi lần restart **mọi người sẽ bị đăng xuất**.

### Kiểm tra domain (bắt buộc cho voice)

File này của bạn đã có `signaling.public-url=https://<domain của bạn>`. Kiểm tra thêm dòng `signaling.allowed-origins` **có chứa đúng domain đó**:

```properties
signaling.allowed-origins=http://localhost:*,http://127.0.0.1:*,https://<domain của bạn>
```

**Vì sao:** cookie gắn với một domain cố định. Server cũng chỉ nhận đăng nhập và WebSocket từ các origin trong danh sách này, để chống trang lạ mượn cookie của bạn (cross-site WebSocket hijacking). Thiếu domain thì đăng nhập sẽ bị **403**.

---

## Bước 3: chạy và đăng nhập

```powershell
.\start.bat
```

- Trong `logs\server.out.log` sẽ có dòng `Voice accounts: 2` (đúng số dòng `voice.users` bạn đã thêm).
- Mở `https://<domain của bạn>/app`. Trang sẽ tự chuyển sang `/login`, bạn đăng nhập rồi bấm vào kênh **General**.
- Nếu app không khởi động: đọc lỗi trong log. Thường là username sai định dạng, hash dán thiếu ký tự, secret ngắn hơn 32 ký tự, hoặc tên trong `voice.admins` không có trong `voice.users`. App **cố ý dừng** để bạn thấy lỗi ngay, thay vì chạy rồi đăng nhập lỗi mà không biết vì sao.

---

## Bước 4: gửi cho bạn bè

Gửi **riêng** cho từng người: link `https://<domain>/app`, username, và mật khẩu (gửi tin nhắn riêng, đừng đăng nhóm).

Họ đăng nhập xong có thể tự đặt **tên hiển thị** trong ⚙ → Account. Username thì không đổi được.

---

## Quản lý về sau

| Muốn | Làm gì |
|---|---|
| Thêm người | Bước 1 → dán thêm một dòng → restart app |
| Đổi mật khẩu của ai đó | Chạy lại `add-user.ps1` cùng username → **thay** dòng cũ → restart |
| Xoá quyền một người | Xoá dòng `voice.users.<tên>` → restart. Cookie của họ hết hiệu lực vì server kiểm tra tài khoản còn tồn tại mỗi lần kết nối |
| Đăng xuất **tất cả** (nghi lộ cookie) | Đổi `voice.session-secret` → restart |
| Mời ai ra khỏi kênh lúc đang gọi | Admin bấm vào ô người đó → **Remove from voice** (họ vẫn vào lại được: đây là kick, không phải ban) |

Bạn bè **không tự đổi mật khẩu được**, vì chưa có trang đó. Trang này sẽ có khi tài khoản chuyển vào database cùng text chat (VOICE.md §12).

---

## Giải thích mở rộng (system design)

- **Đọc nhiều, ghi hiếm** (chữ **Đọc**): tài khoản được đọc mỗi lần đăng nhập và mỗi lần mở WebSocket, nhưng chỉ ghi khi bạn sửa file bằng tay. Một file config là đủ, chưa cần database.
- **Stateless token** (VD13): server không giữ bảng session, nên restart không ai bị đăng xuất. Cái giá là không thu hồi được riêng một token; muốn chặn ai thì xoá tài khoản hoặc đổi secret.
- **Đơn giản**: vài người bạn thì "admin sửa file" rẻ hơn nhiều so với xây trang đăng ký, quên mật khẩu, xác thực email. Khi nào số người hoặc nhu cầu tự quản lý tăng lên (nỗi đau thật), lúc đó mới cần DB và trang tài khoản.
