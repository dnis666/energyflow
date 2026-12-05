package dev.energyflow.trading.adapter.messaging;

import dev.energyflow.trading.config.MessagingProperties;
import dev.energyflow.trading.shared.web.CorrelationId;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.micrometer.tagged.TaggedCircuitBreakerMetrics;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Polls unpublished outbox rows ({@code FOR UPDATE SKIP LOCKED}, so several instances can run), publishes them to Kafka
 * keyed by aggregate id and marks them published in the same transaction. Delivery is at-least-once; consumers dedupe
 * by eventId. A circuit breaker stops hammering the broker while it is unavailable.
 */
@Component
@ConditionalOnProperty(prefix = "energyflow.outbox", name = "enabled", havingValue = "true", matchIfMissing = true)
public class OutboxRelay {

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final JdbcTemplate jdbc;
    private final KafkaTemplate<String, String> kafka;
    private final TransactionTemplate tx;
    private final MessagingProperties.Outbox props;
    private final CircuitBreaker breaker;

    public OutboxRelay(JdbcTemplate jdbc, KafkaTemplate<String, String> kafka, TransactionTemplate tx,
                       MessagingProperties props, MeterRegistry meterRegistry) {
        this.jdbc = jdbc;
        this.kafka = kafka;
        this.tx = tx;
        this.props = props.outbox();
        CircuitBreakerRegistry registry = CircuitBreakerRegistry.of(CircuitBreakerConfig.custom()
                .failureRateThreshold(50)
                .slidingWindowSize(10)
                .minimumNumberOfCalls(5)
                .waitDurationInOpenState(Duration.ofSeconds(15))
                .build());
        this.breaker = registry.circuitBreaker("outbox-kafka");
        TaggedCircuitBreakerMetrics.ofCircuitBreakerRegistry(registry).bindTo(meterRegistry);
    }

    @Scheduled(fixedDelayString = "${energyflow.outbox.poll-interval-ms}")
    public void poll() {
        try {
            int published;
            do {
                published = publishBatch();
            } while (published == props.batchSize());
        } catch (CallNotPermittedException e) {
            log.debug("Outbox relay paused: circuit open");
        } catch (RuntimeException e) {
            log.warn("Outbox relay iteration failed: {}", e.getMessage());
        }
    }

    public int publishBatch() {
        Integer n = tx.execute(status -> {
            List<Row> rows = jdbc.query("""
                    select id, aggregate_id, topic, envelope, correlation_id, event_type from outbox_events
                    where published_at is null order by created_at limit ? for update skip locked
                    """, (rs, i) -> new Row(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3),
                    rs.getString(4), rs.getString(5), rs.getString(6)), props.batchSize());
            int ok = 0;
            for (Row row : rows) {
                try {
                    breaker.executeCheckedSupplier(() -> send(row));
                    jdbc.update("update outbox_events set published_at = now(), attempts = attempts + 1, last_error = null where id = ?", row.id);
                    ok++;
                } catch (CallNotPermittedException e) {
                    throw e;
                } catch (Throwable e) {
                    String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                    jdbc.update("update outbox_events set attempts = attempts + 1, last_error = ? where id = ?",
                            msg.substring(0, Math.min(1000, msg.length())), row.id);
                    log.warn("Failed to publish outbox event {} to {}: {}", row.id, row.topic, msg);
                    break;
                }
            }
            return ok;
        });
        return n == null ? 0 : n;
    }

    private Object send(Row row) throws Exception {
        ProducerRecord<String, String> record = new ProducerRecord<>(row.topic, row.aggregateId.toString(), row.envelope);
        if (row.correlationId != null) {
            record.headers().add(CorrelationId.HEADER, row.correlationId.getBytes(StandardCharsets.UTF_8));
        }
        record.headers().add("eventType", row.eventType.getBytes(StandardCharsets.UTF_8));
        record.headers().add("eventId", row.id.toString().getBytes(StandardCharsets.UTF_8));
        return kafka.send(record).get(props.sendTimeoutMs(), TimeUnit.MILLISECONDS);
    }

    private record Row(UUID id, UUID aggregateId, String topic, String envelope, String correlationId, String eventType) {
    }
}
