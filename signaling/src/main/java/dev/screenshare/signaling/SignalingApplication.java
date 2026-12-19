package dev.screenshare.signaling;

import java.io.Console;
import java.util.Arrays;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

@SpringBootApplication
@ConfigurationPropertiesScan
public class SignalingApplication {

	public static void main(String[] args) {
		// Chế độ phụ: tạo BCrypt hash cho voice.users.<tên>=… (scripts\add-user.ps1 gọi vào đây).
		// Thoát luôn, KHÔNG khởi động Spring: không mở cổng, không đọc secrets.properties.
		if (args.length > 0 && "hash-password".equals(args[0])) {
			System.exit(hashPassword(args.length > 1 ? args[1] : null));
		}
		SpringApplication.run(SignalingApplication.class, args);
	}

	/**
	 * Đọc mật khẩu 2 lần từ console (không hiện ký tự), chỉ in ra hash. Trả về mã thoát.
	 * outFile: ghi hash vào file thay vì stdout. Cần cho script: nếu script bắt stdout thì Java 21 coi như không có
	 * console (System.console() == null) và không đọc được mật khẩu ẩn.
	 */
	private static int hashPassword(String outFile) {
		Console console = System.console();
		if (console == null) {
			System.err.println("hash-password needs an interactive console (run it from a terminal).");
			return 2;
		}
		char[] first = console.readPassword("Password: ");
		char[] second = console.readPassword("Repeat password: ");
		try {
			if (first == null || second == null || first.length == 0 || !Arrays.equals(first, second)) {
				System.err.println("Passwords are empty or do not match.");
				return 1;
			}
			String hash = new BCryptPasswordEncoder().encode(new String(first));
			if (outFile == null) {
				System.out.println(hash);
			} else {
				java.nio.file.Files.writeString(java.nio.file.Path.of(outFile), hash);
			}
			return 0;
		} catch (java.io.IOException e) {
			System.err.println("Cannot write " + outFile + ": " + e.getMessage());
			return 1;
		} finally {
			Arrays.fill(first == null ? new char[0] : first, ' ');
			Arrays.fill(second == null ? new char[0] : second, ' ');
		}
	}
}
