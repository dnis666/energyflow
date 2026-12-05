package dev.energyflow.trading.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "energyflow.security")
public record SecurityProperties(String audience, String issuer, String jwksUri) {
}
