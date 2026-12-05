package com.energyflow.financial.adapters.out.kafka

import com.energyflow.financial.application.CorrelationId
import com.energyflow.financial.config.AppProperties
import org.apache.kafka.clients.producer.ProducerRecord
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.kafka.core.KafkaTemplate
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.transaction.support.TransactionTemplate
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Polls the outbox and publishes pending events. Rows are claimed with FOR UPDATE SKIP LOCKED so several instances can
 * run the relay; delivery is at-least-once (consumers deduplicate by eventId). Failed sends back off exponentially.
 */
@Component
class OutboxRelay(
    private val jdbc: JdbcClient,
    private val kafka: KafkaTemplate<String, String>,
    private val tx: TransactionTemplate,
    private val props: AppProperties,
) {
    private val log = LoggerFactory.getLogger(OutboxRelay::class.java)

    private data class Pending(val id: UUID, val topic: String, val key: String, val envelope: String, val correlationId: String, val attempts: Int)

    @Scheduled(fixedDelayString = "\${app.outbox.poll-interval-ms:500}")
    fun relay() {
        if (!props.outbox.enabled) return
        var published: Int
        do {
            published = tx.execute { publishBatch() }!!
        } while (published == props.outbox.batchSize)
    }

    private fun publishBatch(): Int {
        val batch = jdbc.sql(
            """select id, topic, event_key, envelope, correlation_id, attempts from outbox_event
               where published_at is null and next_attempt_at <= now() order by created_at limit :n for update skip locked""",
        ).param("n", props.outbox.batchSize).query { rs, _ ->
            Pending(rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getInt(6))
        }.list()
        if (batch.isEmpty()) return 0
        var ok = 0
        val futures = batch.map { p ->
            val record = ProducerRecord(p.topic, p.key, p.envelope).apply {
                headers().add(CorrelationId.HEADER, p.correlationId.toByteArray())
                headers().add("eventId", p.id.toString().toByteArray())
            }
            p to kafka.send(record)
        }
        for ((p, future) in futures) {
            try {
                future.get(15, TimeUnit.SECONDS)
                jdbc.sql("update outbox_event set published_at = now(), attempts = attempts + 1, last_error = null where id = :id").param("id", p.id).update()
                ok++
            } catch (ex: Exception) {
                val delaySeconds = (1L shl p.attempts.coerceAtMost(8)).coerceAtMost(300)
                log.warn("outbox publish failed for event {} on {} (attempt {}): {}", p.id, p.topic, p.attempts + 1, ex.message)
                jdbc.sql("update outbox_event set attempts = attempts + 1, last_error = :err, next_attempt_at = now() + make_interval(secs => :delay) where id = :id")
                    .param("err", ex.message?.take(500)).param("delay", delaySeconds.toDouble()).param("id", p.id).update()
            }
        }
        return ok
    }
}
