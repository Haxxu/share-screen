# App Android: design

Một vỏ native mỏng bọc quanh web app hiện có, để bạn bè xem và nói chuyện bằng điện thoại.
Bản tiếng Anh (bản chính): [../ANDROID.md](../ANDROID.md).

## Vấn đề
1. Android cắt mic của tab trình duyệt khi người dùng chuyển sang app khác. Bạn bè vẫn nghe mình, nhưng mình không còn nghe họ. PWA không giải quyết được.
2. Khi trang đang giữ mic, âm thanh có thể bị chuyển sang loa thoại nên xem popup bị nhỏ tiếng (nguyên nhân khả dĩ, chưa đo trên máy của bạn bè).

## Cách làm
Một app Kotlin có một `WebView` mở `https://<domain-của-bạn>/app`. UI, đăng nhập, signaling và WebRTC đều là của web app. Server không đổi: Origin và cookie vẫn là của domain thật.

| # | Quyết định | Vì sao |
|---|---|---|
| AD1 | Mở trang đang chạy thay vì đóng gói bản build web | Sửa web thì điện thoại có ngay, khỏi cài lại APK; không phải đổi CORS hay cookie |
| AD2 | Kotlin thuần, không Capacitor | Chỉ cần vài lệnh native, không cần cả hệ thống plugin |
| AD3 | Foreground service loại `microphone` và `mediaPlayback` | Cho phép app tiếp tục thu âm khi rời màn hình |
| AD4 | Khởi động service lúc app đang hiện, khi trang xin mic | Android 14+ từ chối khởi động service microphone từ nền |
| AD5 | Trang báo vào/rời cuộc gọi qua `addWebMessageListener`, chỉ cho origin của server | Service chỉ chạy khi đang gọi (đỡ pin); origin khác không chạm được code native |
| AD6 | Địa chỉ server nhập ở lần mở đầu, lưu trên điện thoại | Repo và APK công khai; không ghi cứng domain |
| AD7 | Link ra ngoài origin của server mở bằng trình duyệt thường; mic chỉ cấp cho origin đó | Trang khác không bao giờ chạy trong app |
| AD8 | Mặc định phát loa ngoài khi đang gọi, có tai nghe thì dùng tai nghe; có nút đổi loa ngoài/loa thoại trên thông báo | Xử lý vấn đề 2. Nút này chưa kiểm chứng: máy ảo không có loa thoại |
| AD9 | Picture-in-Picture native, chỉ khi video đang fullscreen | WebView không có PiP cho video; thu nhỏ cả trang thì không đọc được |

## Khi hỏng
| Hỏng | Kết quả |
|---|---|
| Hãng máy diệt app chạy nền (Xiaomi, Oppo, Samsung...) | Rớt cuộc gọi; cần bỏ app khỏi tối ưu pin |
| Renderer của WebView crash | App tạo lại WebView và tải lại; người dùng bấm vào kênh lại |
| Vuốt tắt app khỏi Recents | Service dừng, nhả mic |
| Từ chối quyền mic | Chỉ nghe, giống trên web |
| Server cũ chưa gửi tin vào/rời cuộc gọi | Service bật khi xin mic và tắt khi đóng app |

## Giai đoạn
- **A0 (spike)**: AD1–AD9 ở mức tối thiểu. Đạt = trên máy thật, vào voice, dùng Facebook 5 phút mà đầu bên kia vẫn nghe bạn bè nói.
- **A1**: nút tắt mic trên thông báo, ngừng giải mã video khi app bị ẩn.
- Nếu A0 hỏng trên máy thật: viết client WebRTC native (lớn hơn nhiều), quyết định riêng.

## Kết quả A0
Android 16, 5,2 phút mở app khác: mic không bị cắt, số gói đầu bên kia nhận tăng 387 → 16252. Không có service: mic bị cắt trong 20 s và rớt kết nối. Mic máy ảo chỉ phát im lặng, nên kết quả này cho thấy mic vẫn mở và gói vẫn đi, chưa chứng minh nghe được tiếng nói. 

Máy thật (Android 16, 23/12/2026): người dùng báo app chạy tốt khi thử với bạn bè. Chưa có thông tin riêng về: thời gian chạy nền, độ to khi mở popup, nút loa ngoài/loa thoại, tai nghe.

Sao lưu `android/release.jks` và `android/keystore.properties` (đã gitignore): bản cập nhật ký bằng khoá khác sẽ không cài đè được.

## Tải APK: `/download`
Chỉ người đã đăng nhập mới tải được (menu tài khoản, hoặc link ở trang đăng nhập).

| Quyết định | Vì sao |
|---|---|
| Server đọc APK từ một file ngoài jar (`signaling.android-apk`, mặc định `android/dist/screen-share-android.apk`) | Có APK mới thì phát được ngay, không build lại server |
| `GET /api/android-app` và `GET /download/screen-share-android.apk` kiểm tra cùng phiên đăng nhập như `/api/me`, trước khi đụng tới file | Người lạ nhận 401 và không biết được có APK hay không. Ẩn nút không phải là bảo vệ |
| `Cache-Control: private, no-store`, không có ETag | Cloudflare mặc định cache `.apk`; bản do người đã đăng nhập tải không bao giờ được trả từ edge cho người lạ |
| Trang kiểm tra lại phiên trước khi bắt đầu tải | Hết phiên thì về trang đăng nhập, không lưu nội dung lỗi 401 thành `.apk` |

Đánh đổi: không có ETag thì trình duyệt không tải tiếp được khi rớt mạng, phải tải lại từ đầu.
