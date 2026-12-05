package com.energyflow.financial.adapters.`in`.kafka

import com.energyflow.financial.application.BillingService
import com.energyflow.financial.application.ConsumptionMeasured
import com.energyflow.financial.application.ContractActivated
import com.energyflow.financial.application.CorrelationId
import com.energyflow.financial.application.Counterparty
import com.energyflow.financial.application.SystemActors
import com.energyflow.financial.application.req
import com.energyflow.financial.application.str
import com.energyflow.financial.config.Topics
import org.apache.kafka.clients.consumer.ConsumerRecord
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Transactional
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

/**
 * Idempotent consumers: the event id is recorded in processed_events in the same transaction as the side effect, so a
 * redelivered event is a no-op. Failures roll the transaction back (no processed_events row), are retried with exponential
 * backoff and then routed to `<topic>.dlq`. Each topic has its own listener container, so a measurement waiting for its
 * contract activation does not block the activation topic.
 */
private const val GROUP = "financial-service"

@Component
class EventConsumers(
    private val mapper: JsonMapper,
    private val inbox: InboxHandler,
) {
    @KafkaListener(id = "financial-contract-activated", topics = [Topics.CONTRACT_ACTIVATED], groupId = GROUP)
    fun onContractActivated(record: ConsumerRecord<String, String>) = dispatch(record)

    @KafkaListener(id = "financial-contract-terminated", topics = [Topics.CONTRACT_TERMINATED], groupId = GROUP)
    fun onContractTerminated(record: ConsumerRecord<String, String>) = dispatch(record)

    @KafkaListener(id = "financial-consumption-measured", topics = [Topics.CONSUMPTION_MEASURED], groupId = GROUP)
    fun onConsumptionMeasured(record: ConsumerRecord<String, String>) = dispatch(record)

    private fun dispatch(record: ConsumerRecord<String, String>) {
        val envelope = mapper.readTree(record.value())
        val correlation = envelope.str("correlationId")
            ?: record.headers().lastHeader(CorrelationId.HEADER)?.value()?.let { String(it) }
            ?: UUID.randomUUID().toString()
        CorrelationId.with(correlation) { inbox.handle(record.topic(), envelope) }
    }
}

@Component
class InboxHandler(private val jdbc: JdbcClient, private val billing: BillingService) {
    private val log = LoggerFactory.getLogger(InboxHandler::class.java)

    @Transactional
    fun handle(topic: String, envelope: JsonNode) {
        val eventId = UUID.fromString(envelope.req("eventId"))
        val orgId = UUID.fromString(envelope.req("orgId"))
        val first = jdbc.sql("insert into processed_events (event_id, topic) values (:id, :topic) on conflict (event_id) do nothing")
            .param("id", eventId).param("topic", topic).update()
        if (first == 0) {
            log.info("event {} on {} already processed; skipping", eventId, topic)
            return
        }
        val p = envelope.get("payload") ?: throw IllegalArgumentException("missing payload")
        when (topic) {
            Topics.CONTRACT_ACTIVATED -> billing.onContractActivated(orgId, parseActivated(p), SystemActors.KAFKA)
            Topics.CONTRACT_TERMINATED -> billing.onContractTerminated(
                orgId, UUID.fromString(p.req("contractId")), Instant.parse(p.req("terminatedAt")), p.str("reason") ?: "", SystemActors.KAFKA,
            )
            Topics.CONSUMPTION_MEASURED -> billing.onConsumptionMeasured(orgId, parseMeasured(p), SystemActors.KAFKA)
            else -> log.warn("no handler for topic {}", topic)
        }
    }

    private fun parseActivated(p: JsonNode): ContractActivated {
        val cp = p.get("counterparty") ?: throw IllegalArgumentException("missing counterparty")
        val type = p.req("type")
        require(type == "SALE" || type == "PURCHASE") { "invalid contract type $type" }
        return ContractActivated(
            contractId = UUID.fromString(p.req("contractId")), code = p.req("code"), type = type,
            counterparty = Counterparty(UUID.fromString(cp.req("id")), cp.req("name"), cp.req("document")),
            submarket = p.req("submarket"), startDate = LocalDate.parse(p.req("startDate")), endDate = LocalDate.parse(p.req("endDate")),
            monthlyVolumeMwh = BigDecimal(p.req("monthlyVolumeMwh")), priceBrlMwh = BigDecimal(p.req("priceBrlMwh")),
            flexibilityPct = BigDecimal(p.req("flexibilityPct")), billingDay = p.req("billingDay").toInt(), paymentTermDays = p.req("paymentTermDays").toInt(),
        )
    }

    private fun parseMeasured(p: JsonNode) = ConsumptionMeasured(
        measurementId = UUID.fromString(p.req("measurementId")), contractId = UUID.fromString(p.req("contractId")),
        customerId = UUID.fromString(p.req("customerId")), competence = p.req("competence"),
        billableMwh = BigDecimal(p.req("billableMwh")), priceBrlMwh = BigDecimal(p.req("priceBrlMwh")),
    )
}
