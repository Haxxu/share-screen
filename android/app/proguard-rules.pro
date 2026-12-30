# libwebrtc: phần C++ tìm class, method, field Java theo TÊN qua JNI, R8 không nhìn thấy → giữ nguyên cả hai gói.
-keep class org.webrtc.** { *; }
-keep class org.jni_zero.** { *; }
# Lớp do bộ build của Chromium sinh ra, không nằm trong AAR; chỉ JniZero.setJniClassLoader (không dùng) nhắc tới.
-dontwarn org.jni_zero.JniZeroJni
