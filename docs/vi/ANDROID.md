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
| AD8 | ~~Mặc định loa ngoài, có tai nghe thì dùng tai nghe; nút đổi loa ngoài/loa thoại~~ | Thay bằng AD19 ([đường âm thanh](#đường-âm-thanh-cho-tai-nghe-ad19ad22)) |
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
- **A1**: xem nhẹ hơn, xử lý mic trên điện thoại, live từ điện thoại (bên dưới).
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

## A1: xem nhẹ hơn, mic tốt hơn, live từ điện thoại

### Xem nhẹ hơn (web + server)
| # | Quyết định | Vì sao |
|---|---|---|
| AD10 | Người xem gửi **yêu cầu xem** `{maxShortSide, maxFps, paused, mobile}`; người phát chỉ áp vào sender của đúng người đó (`scaleResolutionDownBy`, `maxFramerate`, `maxBitrate`, `active`) | Một điện thoại không được làm giảm chất lượng của người khác; không phải đàm phán lại. Dùng cạnh ngắn thay vì chiều cao để stream dọc từ điện thoại thu nhỏ đúng |
| AD11 | Điện thoại mặc định "Tự động": 1080p30, dùng 4G/5G thì 720p30. Lựa chọn: Tự động / Tiết kiệm data (720p30, khoảng 1,5 Mbps) / Nét (như nguồn) | 1440p60 lên tới 15,5 Mbps, khoảng 7 GB mỗi giờ |
| AD12 | Trang bị ẩn (không ở PiP) quá 3 giây → `paused`: ngừng gửi hình, tiếng và voice vẫn chạy; hiện lại → có hình | Không ai nhìn; đỡ data và pin |
| AD13 | Codec để Auto thì người xem bằng điện thoại được ưu tiên H.264 | Điện thoại thường giải mã bằng phần cứng |

`voice-stream-watch` có thể kèm `view`; tin mới `voice-stream-view {streamer, view}` để đổi khi đang xem. Server kiểm tra người gửi có đang xem stream đó không, kiểm tra và kẹp giá trị, rồi chỉ chuyển đúng các field đó: `voice-stream-watcher-joined {username, view}` và `voice-stream-watcher-view {username, view}`. Server không lưu gì: người xem gửi lại view sau mỗi offer thế hệ mới. Client cũ không có `view` vẫn nhận chất lượng đầy đủ.

### Mic trên điện thoại (web)
| Trường hợp | Xử lý |
|---|---|
| Push to Talk trên màn hình cảm ứng | Nút lớn giữ để nói; thả tay, bị huỷ hay mất con trỏ thì luôn đóng mic |
| Hệ thống chiếm mic (track `mute`), vd có cuộc gọi đến | Huy hiệu "Mic tạm dừng"; có `unmute` thì chạy tiếp, không có thì xin lại mic |
| Track `ended` khi đang ẩn | Xin lại có giãn cách, và thử lại khi trang hiện; không bao giờ xin chồng nhau |
| `AudioContext` bị treo/ngắt | Resume khi trang hiện, khi `statechange` và khi chạm; vòng đo mức chết thì Voice Activity không được để mic đóng trong im lặng |

### Live từ điện thoại (native)
WebView không có `getDisplayMedia`, nên phần chụp, mã hoá và kết nối video là native; trang vẫn lo signaling, quyền và UI.

| # | Quyết định | Vì sao |
|---|---|---|
| AD14 | `MediaProjection` → libwebrtc native → mỗi người xem một kết nối sendonly | H.264 phần cứng, chạy khi app khác đang mở. Đưa frame qua trang thì phải mã hoá hai lần và phụ thuộc WebView bị ẩn |
| AD15 | Dùng y nguyên tin signaling và tên `stream:<user>` như stream từ máy tính; trang chuyển SDP/ICE cho native | Người xem và server không phân biệt được |
| AD16 | Lần nào cũng qua hộp thoại xin phép của hệ thống, service loại `mediaProjection` chỉ khi đang live, có nút Dừng trên thông báo | Luật Android, và người dùng phải luôn thấy màn hình đang được chia sẻ |
| AD17 | Mặc định 720p30, chọn được 1080p30 / 1080p60; độ phân giải tính theo cạnh ngắn | Upload và nhiệt; 3 người xem là tới 3 bộ mã hoá |
| AD18 | Trước mắt chỉ có hình. Mic vẫn đi qua cuộc gọi voice như cũ | Âm thanh máy cần chụp riêng và phải loại chính app mình để không vọng |

Đối tượng cầu nối `AndroidScreen` (WebMessageListener, đúng origin server, chỉ main frame). Tin là chuỗi JSON; `id` = `<người xem>:<gen>` do trang đặt; id lạ bị bỏ qua. Bảng tin nhắn: xem [bản tiếng Anh](../ANDROID.md#live-from-the-phone-native).

`limits` = `{maxBitrate, maxFps, scaleDownBy, active}`. `candidate` = `{candidate, sdpMid, sdpMLineIndex}`. Việc chụp và mọi peer kết thúc khi trang tải lại, cuộc gọi kết thúc, người dùng dừng chia sẻ, hoặc thoát app.

**Riêng tư:** mọi thứ trên màn hình đều được gửi đi, kể cả thông báo và chữ đang gõ. Hộp thoại nói rõ điều này trước khi bắt đầu.

Chi tiết giao thức chốt lúc làm:
- Tin có dạng `{"type": ..., ...}`, field phẳng; `limits` và `candidate` nằm lồng bên trong. Ngoài cuộc gọi chỉ trả lời `hello`. Giá trị ngoài khoảng thì bỏ cả tin.
- `capture-stop` không được trả lời khi chẳng chụp gì. `capture-quality` luôn được trả lời bằng `capture-size`.
- `peer-error.op` là loại tin; lỗi ở open, offer hay answer thì trang dựng lại peer đó.
- Limits không mang mode: native lấy "giữ độ nét" hay "giữ fps" từ mode lúc chụp.
- Tắt màn hình là dừng chia sẻ, nên màn hình khoá không bao giờ bị gửi đi.
- Tạm dừng khi ẩn (AD12) áp dụng cả với người xem trên máy tính khi cửa sổ bị thu nhỏ hoặc che kín.

## Đường âm thanh cho tai nghe (AD19–AD22)

Tai nghe Bluetooth Classic không thể vừa phát chất lượng cao (A2DP) vừa dùng mic của nó (SCO: mono, chất lượng thấp). Nên người dùng chọn đường.

| # | Quyết định | Vì sao |
|---|---|---|
| AD19 | Đường = cặp đầu ra + mic: `auto`, `headset-phone-mic`, `headset`, `speaker`, `earpiece`. Chỉ bật đường đang làm được | Android không cho ghép mọi cặp |
| AD20 | `auto`: BLE Audio hoặc tai nghe dây/USB có mic → `headset`; Bluetooth Classic hoặc tai nghe không mic → `headset-phone-mic`; không có gì → `speaker`. Tai nghe cắm sau cùng thắng; rút ra thì quay lại. Lựa chọn lưu trên máy, áp dụng khi thiết bị có mặt. Đang chọn `speaker`/`earpiece` mà cắm tai nghe thì dùng tai nghe tới khi rút hoặc chọn lại | Mặc định nghe hay và không vọng |
| AD21 | Đường có thể ép khử echo: **tắt** cho `headset-phone-mic` trên Bluetooth (khử echo phần cứng của WebView đẩy máy sang chế độ đàm thoại, mất A2DP); **bật** cho `headset` trên Bluetooth Classic, cho `earpiece`, và cho `speaker` khi đang cắm tai nghe (chỉ tiếng kiểu đàm thoại mới ra đó). Trang có ghi rõ | WebView sở hữu bộ thu và phát, ta chỉ lái được qua constraints |
| AD22 | Cầu nối `AndroidAudio`; app đặt lại đường mỗi khi mic mở/đóng, thiết bị đổi, và mỗi giây | WebView cũng đặt mode và thiết bị đàm thoại, trong cùng process |

| Trường hợp | Xử lý |
|---|---|
| SCO không thông sau 5 s, hoặc tai nghe cắt | Lùi về `headset-phone-mic` (hoặc `speaker`), `reason: sco-failed`; chọn lại `headset` hoặc kết nối lại để thử |
| Cuộc gọi điện thoại (IN_CALL / đổ chuông) | Không đụng gì; xong thì đặt lại |
| App khác đổi mode hoặc thiết bị | Đặt lại; Android ưu tiên app đang giữ mode |
| Tai nghe dây/USB **có** mic | `headset-phone-mic` không dùng được: Android chọn mic tai nghe, app không sở hữu bộ thu |
| Hết cuộc gọi | Bỏ thiết bị đàm thoại, dừng SCO, trả lại mode và nút âm lượng |
| Nút âm lượng | Theo đúng luồng đang phát (media hoặc cuộc gọi) |
| Nút trên thông báo | Tai nghe ↔ loa ngoài; không có tai nghe thì loa ngoài ↔ loa thoại |
| APK cũ hoặc trình duyệt | Không có cầu nối, trang giữ nguyên |

Cầu nối `AndroidAudio` (cùng ranh giới với `AndroidScreen`): trang → `{type:"get"}`, `{type:"route", id}`; native → `{type:"state", selected, active, routes:[{id, available, device?, why?}], sco:"off|connecting|on|failed", aec:"keep|on|off", mic:"default|speakerphone", reason?, diag}` mỗi khi đổi. Khi `mic:"speakerphone"`, trang mở mic bằng thiết bị "Speakerphone" của WebView để WebView không tự bật SCO. Có cầu nối thì bỏ qua hai ô chọn thiết bị của trình duyệt. Không xin quyền mới.

Đọc trong source Chromium (nhánh main; WebView trên máy có thể khác): mở mic là chọn thiết bị đàm thoại trên mọi bản Android (mặc định: dây, USB, Bluetooth, loa); `MODE_IN_COMMUNICATION` và preset voice-communication chỉ dùng khi xin khử echo phần cứng; `echoCancellation:false` bỏ nó; trước Android 12, WebView chỉ bật SCO khi có quyền `BLUETOOTH`, app không xin.

**Chưa kiểm chứng** (máy ảo không có Bluetooth, loa thoại, tai nghe): chuyển A2DP/SCO thật và chất lượng tiếng, broadcast trạng thái SCO và hạn 5 s, ép AEC trên máy có khử echo phần cứng, tiếng đang phát có đổi theo đường mà không cần vào lại hay không, BLE Audio, dây/USB, hai tai nghe, cuộc gọi điện thoại, Android 8–11.

### Checklist trên máy thật
Mở nút đường âm thanh ở bảng voice → Thông tin chẩn đoán → Sao chép.

1. Tai nghe Bluetooth, Tự động: tiếng đầy đủ, người kia nghe được. Kỳ vọng `active: headset-phone-mic`, `mode: 0`, `recording: device=MIC`, `sco: off`.
2. Chọn "mic tai nghe": tiếng kém đi, dùng mic tai nghe. Kỳ vọng `sco: on`, `mode: 3`, `communicationDevice: BT_SCO`.
3. Chọn lại mic điện thoại: tiếng hay trở lại (nếu không, rời kênh vào lại và báo lại).
4. Tắt tai nghe rồi bật: ra loa, rồi về tai nghe.
5. Dùng app khác một phút: hai bên vẫn nghe nhau.
6. Nhận một cuộc gọi điện thoại rồi cúp: đường cũ trở lại.
