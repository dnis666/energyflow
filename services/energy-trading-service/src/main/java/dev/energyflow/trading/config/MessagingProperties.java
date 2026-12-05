package dev.energyflow.trading.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "energyflow")
public record MessagingProperties(Outbox outbox, Kafka kafka) {

    public record Outbox(boolean enabled, long pollIntervalMs, int batchSize, long sendTimeoutMs) {
    }

    public record Kafka(boolean consumerEnabled, Retry retry) {
    }

    public record Retry(long initialIntervalMs, double multiplier, int maxAttempts) {
    }
}
