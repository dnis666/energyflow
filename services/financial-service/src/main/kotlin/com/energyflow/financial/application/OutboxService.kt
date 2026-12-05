package com.energyflow.financial.application

import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import tools.jackson.databind.json.JsonMapper
import java.time.Clock
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/** Writes integration events to the transactional outbox; must be called inside the business transaction. */
@Service
class OutboxService(private val jdbc: JdbcClient, private val mapper: JsonMapper, private val clock: Clock) {

    fun enqueue(orgId: UUID, topic: String, key: UUID, payload: Map<String, Any?>): UUID {
        val eventId = UUID.randomUUID()
        val correlationId = CorrelationId.current()
        val envelope = linkedMapOf(
            "eventId" to eventId.toString(),
            "eventType" to topic.substringBeforeLast(".v"),
            "schemaVersion" to topic.substringAfterLast(".v").toInt(),
            "occurredAt" to Instant.now(clock).truncatedTo(ChronoUnit.MILLIS).toString(),
            "orgId" to orgId.toString(),
            "correlationId" to correlationId,
            "producer" to "financial-service",
            "payload" to payload,
        )
        jdbc.sql(
            """insert into outbox_event (id, org_id, topic, event_key, envelope, correlation_id)
               values (:id, :org, :topic, :key, :envelope, :corr)""",
        )
            .param("id", eventId).param("org", orgId).param("topic", topic).param("key", key.toString())
            .param("envelope", mapper.writeValueAsString(envelope)).param("corr", correlationId)
            .update()
        return eventId
    }
}
