package com.energyflow.financial.it

import com.energyflow.financial.application.BillingService
import com.energyflow.financial.application.Caller
import com.energyflow.financial.application.ConsumptionMeasured
import com.energyflow.financial.application.ContractActivated
import com.energyflow.financial.application.Counterparty
import com.energyflow.financial.config.Topics
import org.apache.kafka.clients.admin.NewTopic
import org.junit.jupiter.api.BeforeEach
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.testcontainers.service.connection.ServiceConnection
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.http.MediaType
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.kafka.core.KafkaAdmin
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders
import org.testcontainers.kafka.KafkaContainer
import org.testcontainers.postgresql.PostgreSQLContainer
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

@TestConfiguration(proxyBeanMethods = false)
class TestInfrastructure {
    @Bean
    @ServiceConnection
    fun postgres(): PostgreSQLContainer = PostgreSQLContainer("postgres:17.6-alpine")

    @Bean
    @ServiceConnection
    fun kafka(): KafkaContainer = KafkaContainer("apache/kafka:4.4.0")

    @Bean
    fun topics(): KafkaAdmin.NewTopics {
        val names = listOf(
            Topics.CONTRACT_ACTIVATED, Topics.CONTRACT_TERMINATED, Topics.CONSUMPTION_MEASURED, Topics.INVOICE_ISSUED,
            Topics.INVOICE_OVERDUE, Topics.PAYMENT_CONFIRMED, Topics.PAYMENT_FAILED,
        )
        return KafkaAdmin.NewTopics(*(names.map { NewTopic(it, 3, 1) } + names.map { NewTopic(Topics.dlq(it), 1, 1) }).toTypedArray())
    }
}

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = [
        "app.outbox.poll-interval-ms=200", "app.payment-provider.initial-backoff-ms=100",
        "app.consumer.missing-terms.initial-interval-ms=300", "app.consumer.missing-terms.max-interval-ms=2000", "app.consumer.missing-terms.max-attempts=8",
    ],
)
@AutoConfigureMockMvc
@Import(TestInfrastructure::class)
abstract class IntegrationTest {
    @Autowired lateinit var mvc: MockMvc
    @Autowired lateinit var jdbc: JdbcClient
    @Autowired lateinit var mapper: JsonMapper
    @Autowired lateinit var billing: BillingService

    lateinit var org: UUID

    @BeforeEach
    fun newTenant() {
        org = UUID.randomUUID()
    }

    fun auth(orgId: UUID = org, vararg roles: String = arrayOf("FINANCIAL_ANALYST")) =
        jwt().jwt { it.subject(userIdFor(roles.first())).claim("org_id", orgId.toString()).claim("preferred_username", "tester-${roles.first().lowercase()}").claim("realm_access", mapOf("roles" to roles.toList())) }
            .authorities(roles.map { SimpleGrantedAuthority("ROLE_$it") })

    fun userIdFor(role: String): String = UUID.nameUUIDFromBytes("tester-$role".toByteArray()).toString()

    fun caller(orgId: UUID = org) = Caller(orgId, userIdFor("FINANCIAL_ANALYST"), setOf("FINANCIAL_ANALYST"))

    fun get(url: String, orgId: UUID = org, vararg roles: String = arrayOf("FINANCIAL_ANALYST")): MockHttpServletRequestBuilder =
        MockMvcRequestBuilders.get(url).with(auth(orgId, *roles))

    fun post(url: String, body: Any?, orgId: UUID = org, key: String? = UUID.randomUUID().toString(), vararg roles: String = arrayOf("FINANCIAL_ANALYST")): MockHttpServletRequestBuilder {
        val b = MockMvcRequestBuilders.post(url).with(auth(orgId, *roles)).contentType(MediaType.APPLICATION_JSON)
        if (body != null) b.content(if (body is String) body else mapper.writeValueAsString(body))
        if (key != null) b.header("Idempotency-Key", key)
        return b
    }

    fun json(s: String): JsonNode = mapper.readTree(s)

    data class SaleContract(val contractId: UUID, val customerId: UUID)

    fun activateSaleContract(orgId: UUID = org, start: LocalDate = LocalDate.of(2026, 1, 1), end: LocalDate = LocalDate.of(2027, 12, 31), price: String = "200.00"): SaleContract {
        val contract = UUID.randomUUID()
        val customer = UUID.randomUUID()
        billing.onContractActivated(
            orgId,
            ContractActivated(contract, "CV-T-${contract.toString().take(6)}", "SALE", Counterparty(customer, "Cliente Teste Ltda", "12.345.678/0001-95"), "SE",
                start, end, BigDecimal("100.000"), BigDecimal(price), BigDecimal("10.00"), 10, 15),
            "test",
        )
        jdbc.sql("update customer_account set credit_limit = 500000 where id = :id").param("id", customer).update()
        return SaleContract(contract, customer)
    }

    /** Issues an invoice of amount mwh x price through the same path as the Kafka consumer. */
    fun issueInvoice(c: SaleContract, competence: String = "2026-11", mwh: String = "5.000", price: String = "200.00", orgId: UUID = org): UUID =
        billing.onConsumptionMeasured(orgId, ConsumptionMeasured(UUID.randomUUID(), c.contractId, c.customerId, competence, BigDecimal(mwh), BigDecimal(price)), "test")!!.id

    fun count(sql: String, vararg params: Pair<String, Any>): Long =
        jdbc.sql(sql).params(params.toMap()).query(Long::class.java).single()

    fun trialBalanced(orgId: UUID = org): Boolean =
        jdbc.sql("select coalesce(sum(case when side = 'D' then amount else -amount end), 0) from journal_line where org_id = :org")
            .param("org", orgId).query(BigDecimal::class.java).single().signum() == 0
}
