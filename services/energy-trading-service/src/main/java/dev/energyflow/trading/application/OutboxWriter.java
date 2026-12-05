package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.OutboxEventEntity;
import dev.energyflow.trading.adapter.persistence.OutboxRepository;
import dev.energyflow.trading.shared.web.CorrelationId;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/** Writes integration events to the transactional outbox (same transaction as the state change). */
@Component
public class OutboxWriter {

    private final OutboxRepository repository;
    private final JsonMapper jsonMapper;
    private final TimeProvider time;

    public OutboxWriter(OutboxRepository repository, JsonMapper jsonMapper, TimeProvider time) {
        this.repository = repository;
        this.jsonMapper = jsonMapper;
        this.time = time;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public UUID append(UUID orgId, String aggregateType, UUID aggregateId, String eventType, Object payload) {
        UUID eventId = UUID.randomUUID();
        String correlationId = CorrelationId.currentOrNew();
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventId", eventId.toString());
        envelope.put("eventType", eventType);
        envelope.put("schemaVersion", 1);
        envelope.put("occurredAt", time.now().toString());
        envelope.put("orgId", orgId.toString());
        envelope.put("correlationId", correlationId);
        envelope.put("producer", EventTypes.PRODUCER);
        envelope.put("payload", payload);
        repository.save(new OutboxEventEntity(eventId, orgId, aggregateType, aggregateId, eventType,
                EventTypes.topic(eventType, 1), jsonMapper.writeValueAsString(envelope), correlationId, time.now()));
        return eventId;
    }
}
