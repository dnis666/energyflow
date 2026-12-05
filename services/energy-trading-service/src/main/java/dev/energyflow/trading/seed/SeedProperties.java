package dev.energyflow.trading.seed;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "energyflow.seed")
public record SeedProperties(boolean enabled, String dir, String profile) {
}
