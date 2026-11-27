package dev.screenshare.signaling;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class SignalingApplication {

	public static void main(String[] args) {
		SpringApplication.run(SignalingApplication.class, args);
	}
}
