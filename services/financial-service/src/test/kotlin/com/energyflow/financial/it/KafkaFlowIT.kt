package com.energyflow.financial.it

import com.energyflow.financial.config.Topics
import org.apache.kafka.clients.consumer.ConsumerConfig
import org.apache.kafka.clients.consumer.KafkaConsumer
import org.apache.kafka.clients.producer.ProducerRecord
import org.apache.kafka.common.serialization.StringDeserializer
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.kafka.core.KafkaTemplate
import org.testcontainers.kafka.KafkaContainer
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class KafkaFlowIT : IntegrationTest() {
    @Autowired lateinit var kafka: KafkaTemplate<String, String>
    @Autowired lateinit var broker: KafkaContainer

    private fun envelope(eventId: UUID, type: String, correlation: String, payload: Map<String, Any?>) = mapper.writeValueAsString(
        mapOf(
            "eventId" to eventId.toString(), "eventType" to type, "schemaVersion" to 1, "occurredAt" to Instant.now().toString(),
            "orgId" to org.toString(), "correlationId" to correlation, "producer" to "energy-trading-service", "payload" to payload,
        ),
    )

    private fun send(topic: String, key: UUID, value: String) {
        kafka.send(ProducerRecord(topic, key.toString(), value)).get()
    }

    private fun activated(contract: UUID, customer: UUID, submarket: String = "SE", billingDay: Int = 10, paymentTermDays: Int = 15) = mapOf(
        "contractId" to contract.toString(), "code" to "CV-2026-T0001", "type" to "SALE",
        "counterparty" to mapOf("id" to customer.toString(), "name" to "Metalúrgica Teste Ltda", "document" to "12.345.678/0001-95"),
        "submarket" to submarket, "startDate" to "2026-06-01", "endDate" to "2027-05-31", "monthlyVolumeMwh" to "850.000", "priceBrlMwh" to "212.40",
        "flexibilityPct" to "10.00", "billingDay" to billingDay, "paymentTermDays" to paymentTermDays, "opportunityId" to null,
    )

    private fun dlqConsumer() = KafkaConsumer<String, String>(
        mapOf(
            ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG to broker.bootstrapServers, ConsumerConfig.GROUP_ID_CONFIG to "dlq-${UUID.randomUUID()}",
            ConsumerConfig.AUTO_OFFSET_RESET_CONFIG to "earliest", ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
            ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
        ),
    )

    private fun measured(contract: UUID, customer: UUID, competence: String) = mapOf(
        "measurementId" to UUID.randomUUID().toString(), "contractId" to contract.toString(), "customerId" to customer.toString(),
        "competence" to competence, "consumedMwh" to "871.204", "contractedMwh" to "850.000", "billableMwh" to "871.204",
        "deviationMwh" to "21.204", "priceBrlMwh" to "212.40",
    )

    @Test
    fun `contract activation then measurement issues one invoice, posts ledger and publishes invoice issued via outbox`() {
        val contract = UUID.randomUUID()
        val customer = UUID.randomUUID()
        send(Topics.CONTRACT_ACTIVATED, contract, envelope(UUID.randomUUID(), "energy.contract.activated", "corr-act", activated(contract, customer)))
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from billing_schedule where contract_id = :c", "c" to contract) == 12L }
        assertEquals(1, count("select count(*) from customer_account where id = :c and org_id = :o", "c" to customer, "o" to org))

        val measurementEvent = UUID.randomUUID()
        val correlation = "corr-${UUID.randomUUID()}"
        val event = envelope(measurementEvent, "energy.consumption.measured", correlation, measured(contract, customer, "2026-11"))
        send(Topics.CONSUMPTION_MEASURED, contract, event)
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from invoice where contract_id = :c", "c" to contract) == 1L }

        val invoice = jdbc.sql("select id, amount::text, status from invoice where contract_id = :c").param("c", contract)
            .query { rs, _ -> Triple(rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3)) }.single()
        assertEquals("185043.73", invoice.second) // 871.204 x 212.40 = 185043.7296 -> HALF_EVEN
        assertEquals("OPEN", invoice.third)
        assertEquals(1, count("select count(*) from journal_entry where source_type = 'INVOICE_ISSUED' and source_id = :i", "i" to invoice.first))
        assertEquals("INVOICED", jdbc.sql("select status from billing_schedule where contract_id = :c and competence = '2026-11'").param("c", contract).query(String::class.java).single())

        // duplicates: same event redelivered and a different measurement for the same contract/competence
        send(Topics.CONSUMPTION_MEASURED, contract, event)
        val second = UUID.randomUUID()
        send(Topics.CONSUMPTION_MEASURED, contract, envelope(second, "energy.consumption.measured", "corr-dup", measured(contract, customer, "2026-11")))
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from processed_events where event_id = :e", "e" to second) == 1L }
        assertEquals(1, count("select count(*) from invoice where contract_id = :c", "c" to contract))

        await().atMost(Duration.ofSeconds(30)).until {
            count("select count(*) from outbox_event where topic = :t and event_key = :k and published_at is not null", "t" to Topics.INVOICE_ISSUED, "k" to invoice.first.toString()) == 1L
        }
        val consumer = KafkaConsumer<String, String>(
            mapOf(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG to broker.bootstrapServers, ConsumerConfig.GROUP_ID_CONFIG to "it-${UUID.randomUUID()}",
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG to "earliest", ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
                ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
            ),
        )
        consumer.use { c ->
            c.subscribe(listOf(Topics.INVOICE_ISSUED))
            var found: org.apache.kafka.clients.consumer.ConsumerRecord<String, String>? = null
            await().atMost(Duration.ofSeconds(30)).until {
                found = c.poll(Duration.ofMillis(500)).firstOrNull { it.key() == invoice.first.toString() } ?: found
                found != null
            }
            val record = assertNotNull(found)
            val env = json(record.value())
            assertEquals("financial.invoice.issued", env.get("eventType").asString())
            assertEquals("financial-service", env.get("producer").asString())
            assertEquals(org.toString(), env.get("orgId").asString())
            assertEquals(correlation, env.get("correlationId").asString())
            assertEquals(correlation, String(record.headers().lastHeader("X-Correlation-Id").value()))
            assertEquals("185043.73", env.get("payload").get("amount").asString())
            assertEquals(contract.toString(), env.get("payload").get("contractId").asString())
        }
    }

    @Test
    fun `contract termination cancels pending schedule after the termination month`() {
        val contract = UUID.randomUUID()
        val customer = UUID.randomUUID()
        send(Topics.CONTRACT_ACTIVATED, contract, envelope(UUID.randomUUID(), "energy.contract.activated", "c1", activated(contract, customer)))
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from billing_schedule where contract_id = :c", "c" to contract) == 12L }
        send(Topics.CONTRACT_TERMINATED, contract, envelope(UUID.randomUUID(), "energy.contract.terminated", "c2",
            mapOf("contractId" to contract.toString(), "terminatedAt" to "2026-12-15T12:00:00Z", "reason" to "rescisão amigável")))
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from billing_schedule where contract_id = :c and status = 'CANCELLED'", "c" to contract) == 5L }
        assertEquals(7, count("select count(*) from billing_schedule where contract_id = :c and status = 'PENDING'", "c" to contract))
        assertEquals("TERMINATED", jdbc.sql("select status from contract_terms where id = :c").param("c", contract).query(String::class.java).single())
    }

    @Test
    fun `poison message is retried and routed to the DLQ`() {
        val bad = UUID.randomUUID()
        send(Topics.CONSUMPTION_MEASURED, bad, envelope(bad, "energy.consumption.measured", "poison", mapOf("contractId" to "not-a-uuid")))
        val consumer = KafkaConsumer<String, String>(
            mapOf(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG to broker.bootstrapServers, ConsumerConfig.GROUP_ID_CONFIG to "dlq-${UUID.randomUUID()}",
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG to "earliest", ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
                ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG to StringDeserializer::class.java,
            ),
        )
        consumer.use { c ->
            c.subscribe(listOf(Topics.dlq(Topics.CONSUMPTION_MEASURED)))
            await().atMost(Duration.ofSeconds(60)).until { c.poll(Duration.ofMillis(500)).any { it.key() == bad.toString() } }
        }
        assertEquals(0, count("select count(*) from processed_events where event_id = :e", "e" to bad))
    }

    @Test
    fun `measurement consumed before its contract activation waits for the real contract terms`() {
        val contract = UUID.randomUUID()
        val customer = UUID.randomUUID()
        val measurementEvent = UUID.randomUUID()
        send(Topics.CONSUMPTION_MEASURED, contract, envelope(measurementEvent, "energy.consumption.measured", "ooo-1", measured(contract, customer, "2026-11")))

        await().pollDelay(Duration.ofMillis(1500)).atMost(Duration.ofSeconds(5)).until { true }
        assertEquals(0, count("select count(*) from invoice where contract_id = :c", "c" to contract))
        assertEquals(0, count("select count(*) from billing_schedule where contract_id = :c", "c" to contract))
        assertEquals(0, count("select count(*) from processed_events where event_id = :e", "e" to measurementEvent))

        send(Topics.CONTRACT_ACTIVATED, contract, envelope(UUID.randomUUID(), "energy.contract.activated", "ooo-2",
            activated(contract, customer, submarket = "NE", billingDay = 5, paymentTermDays = 20)))
        await().atMost(Duration.ofSeconds(30)).until { count("select count(*) from invoice where contract_id = :c", "c" to contract) == 1L }

        val (invoiceId, termDays) = jdbc.sql("select id, due_date - issue_date from invoice where contract_id = :c").param("c", contract)
            .query { rs, _ -> rs.getObject(1, UUID::class.java) to rs.getInt(2) }.single()
        assertEquals(20, termDays)
        val description = jdbc.sql("select description from invoice_item where invoice_id = :i").param("i", invoiceId).query(String::class.java).single()
        assertTrue(description.endsWith("(NE)"), description)

        assertEquals(12, count("select count(*) from billing_schedule where contract_id = :c", "c" to contract))
        val slot = jdbc.sql("select status, invoice_id, planned_issue_date::text, planned_due_date::text from billing_schedule where contract_id = :c and competence = '2026-11'")
            .param("c", contract).query { rs, _ -> listOf(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)) }.single()
        assertEquals(listOf("INVOICED", invoiceId.toString(), "2026-12-05", "2026-12-25"), slot)
        assertEquals(11, count("select count(*) from billing_schedule where contract_id = :c and status = 'PENDING'", "c" to contract))
        assertEquals(1, count("select count(*) from processed_events where event_id = :e", "e" to measurementEvent))
    }

    @Test
    fun `measurement whose contract never activates goes to the DLQ without guessed terms`() {
        val contract = UUID.randomUUID()
        val event = UUID.randomUUID()
        send(Topics.CONSUMPTION_MEASURED, contract, envelope(event, "energy.consumption.measured", "orphan", measured(contract, UUID.randomUUID(), "2026-11")))
        dlqConsumer().use { c ->
            c.subscribe(listOf(Topics.dlq(Topics.CONSUMPTION_MEASURED)))
            await().atMost(Duration.ofSeconds(60)).until { c.poll(Duration.ofMillis(500)).any { it.key() == contract.toString() } }
        }
        assertEquals(0, count("select count(*) from invoice where contract_id = :c", "c" to contract))
        assertEquals(0, count("select count(*) from billing_schedule where contract_id = :c", "c" to contract))
        assertEquals(0, count("select count(*) from processed_events where event_id = :e", "e" to event))
    }
}
