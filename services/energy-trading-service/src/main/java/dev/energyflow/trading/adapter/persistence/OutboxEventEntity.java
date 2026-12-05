package dev.energyflow.trading.adapter.persistence;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "outbox_events")
public class OutboxEventEntity {

    @Id
    private UUID id;
    private UUID orgId;
    private String aggregateType;
    private UUID aggregateId;
    private String eventType;
    private String topic;
    private String envelope;
    private String correlationId;
    private Instant createdAt;
    private Instant publishedAt;
    private int attempts;
    private String lastError;

    protected OutboxEventEntity() {
    }

    public OutboxEventEntity(UUID id, UUID orgId, String aggregateType, UUID aggregateId, String eventType, String topic,
                             String envelope, String correlationId, Instant now) {
        this.id = id;
        this.orgId = orgId;
        this.aggregateType = aggregateType;
        this.aggregateId = aggregateId;
        this.eventType = eventType;
        this.topic = topic;
        this.envelope = envelope;
        this.correlationId = correlationId;
        this.createdAt = now;
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public UUID getAggregateId() { return aggregateId; }
    public String getEventType() { return eventType; }
    public String getTopic() { return topic; }
    public String getEnvelope() { return envelope; }
    public String getCorrelationId() { return correlationId; }
    public Instant getPublishedAt() { return publishedAt; }
    public int getAttempts() { return attempts; }
}
