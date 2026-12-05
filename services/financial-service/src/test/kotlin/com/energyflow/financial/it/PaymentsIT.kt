package com.energyflow.financial.it

import com.energyflow.financial.config.AppProperties
import com.energyflow.financial.domain.payments.WebhookSignature
import org.awaitility.Awaitility.await
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.http.MediaType
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.header
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class PaymentsIT : IntegrationTest() {
    @Autowired lateinit var props: AppProperties

    private fun webhook(body: String, signature: String? = WebhookSignature.sign(props.paymentProvider.webhookSecret, body.toByteArray())) =
        MockMvcRequestBuilders.post("/api/v1/financial/webhooks/payment-provider").contentType(MediaType.APPLICATION_JSON).content(body)
            .apply { if (signature != null) header("X-Provider-Signature", signature) }

    private fun paidEvent(reference: String, amount: String, eventId: String = UUID.randomUUID().toString()) =
        """{"eventId":"$eventId","type":"CHARGE_PAID","providerReference":"$reference","amount":"$amount","occurredAt":"${Instant.now()}"}"""

    private fun createCharge(invoice: UUID, amount: String?, method: String = "PIX"): Pair<String, String> {
        val res = mvc.perform(post("/api/v1/financial/invoices/$invoice/charges", mapOf("amount" to amount, "method" to method)))
            .andExpect(status().isCreated).andReturn().response.contentAsString
        val node = json(res)
        return node.get("id").asString() to node.get("providerReference").asString()
    }

    @Test
    fun `manual issuance requires Idempotency-Key, replays identical requests and rejects key reuse with another body`() {
        val c = activateSaleContract()
        val body = mapOf("contractId" to c.contractId.toString(), "competence" to "2026-10", "billableMwh" to "12.345")
        mvc.perform(post("/api/v1/financial/invoices", body, key = null)).andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/idempotency-key-required"))
        val key = UUID.randomUUID().toString()
        val first = mvc.perform(post("/api/v1/financial/invoices", body, key = key)).andExpect(status().isCreated)
            .andExpect(jsonPath("$.amount").value("2469.00")).andReturn().response.contentAsString
        val replay = mvc.perform(post("/api/v1/financial/invoices", body, key = key)).andExpect(status().isCreated)
            .andExpect(header().string("Idempotent-Replayed", "true")).andReturn().response.contentAsString
        assertEquals(first, replay)
        mvc.perform(post("/api/v1/financial/invoices", body + ("billableMwh" to "1.000"), key = key)).andExpect(status().`is`(422))
            .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/idempotency-key-reused"))
        mvc.perform(post("/api/v1/financial/invoices", body)).andExpect(status().isConflict)
        assertEquals(1, count("select count(*) from invoice where contract_id = :c", "c" to c.contractId))
    }

    @Test
    fun `charge confirmed by webhook creates one payment even when the webhook is delivered twice`() {
        val invoice = issueInvoice(activateSaleContract(), mwh = "5.000")
        val (chargeId, ref) = createCharge(invoice, null)
        val event = paidEvent(ref, "1000.00")
        mvc.perform(webhook(event)).andExpect(status().isOk).andExpect(jsonPath("$.outcome").value("CONFIRMED"))
        mvc.perform(webhook(event)).andExpect(status().isOk).andExpect(jsonPath("$.outcome").value("DUPLICATE"))
        mvc.perform(webhook(paidEvent(ref, "1000.00"))).andExpect(status().isOk).andExpect(jsonPath("$.outcome").value("IGNORED_CONFIRMED"))
        assertEquals(1, count("select count(*) from payment where invoice_id = :i", "i" to invoice))
        mvc.perform(get("/api/v1/financial/invoices/$invoice")).andExpect(status().isOk)
            .andExpect(jsonPath("$.invoice.status").value("PAID")).andExpect(jsonPath("$.invoice.outstanding").value("0.00"))
            .andExpect(jsonPath("$.payments[0].feeAmount").value("2.00"))
        mvc.perform(get("/api/v1/financial/charges/$chargeId")).andExpect(jsonPath("$.status").value("CONFIRMED"))
        assertEquals(1, count("select count(*) from journal_entry where org_id = :o and source_type = 'PAYMENT_RECEIVED'", "o" to org))
        assertEquals(1, count("select count(*) from journal_entry where org_id = :o and source_type = 'BANK_FEE'", "o" to org))
        assertEquals(1, count("select count(*) from outbox_event where org_id = :o and topic = 'financial.payment.confirmed.v1'", "o" to org))
        assertTrue(trialBalanced())
    }

    @Test
    fun `invalid signature is rejected with 401 and nothing is recorded`() {
        val invoice = issueInvoice(activateSaleContract())
        val (_, ref) = createCharge(invoice, "10.00")
        mvc.perform(webhook(paidEvent(ref, "10.00"), "sha256=deadbeef")).andExpect(status().isUnauthorized)
        mvc.perform(webhook(paidEvent(ref, "10.00"), null)).andExpect(status().isUnauthorized)
        assertEquals(0, count("select count(*) from payment where invoice_id = :i", "i" to invoice))
    }

    @Test
    fun `failed charge publishes payment failed and keeps the invoice open`() {
        val invoice = issueInvoice(activateSaleContract())
        val (chargeId, ref) = createCharge(invoice, null, "BOLETO")
        val body = """{"eventId":"${UUID.randomUUID()}","type":"CHARGE_FAILED","providerReference":"$ref","amount":"1000.00","failureReason":"BOLETO_EXPIRADO"}"""
        mvc.perform(webhook(body)).andExpect(jsonPath("$.outcome").value("FAILED"))
        mvc.perform(get("/api/v1/financial/charges/$chargeId")).andExpect(jsonPath("$.status").value("FAILED")).andExpect(jsonPath("$.failureReason").value("BOLETO_EXPIRADO"))
        mvc.perform(get("/api/v1/financial/invoices/$invoice")).andExpect(jsonPath("$.invoice.status").value("OPEN")).andExpect(jsonPath("$.attempts[0].status").value("FAILED"))
        assertEquals(1, count("select count(*) from outbox_event where org_id = :o and topic = 'financial.payment.failed.v1'", "o" to org))
    }

    @Test
    fun `partial payments accumulate and overpayment is prevented`() {
        val invoice = issueInvoice(activateSaleContract(), mwh = "5.000")
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "400.00", "method" to "TED")))
            .andExpect(status().isCreated).andExpect(jsonPath("$.invoiceStatus").value("PARTIALLY_PAID"))
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "600.01", "method" to "TED")))
            .andExpect(status().`is`(422)).andExpect(jsonPath("$.type").value("https://energyflow.example/problems/overpayment"))
        mvc.perform(post("/api/v1/financial/invoices/$invoice/charges", mapOf("amount" to "700.00", "method" to "PIX"))).andExpect(status().`is`(422))
        val (_, ref) = createCharge(invoice, "500.00")
        mvc.perform(post("/api/v1/financial/invoices/$invoice/charges", mapOf("amount" to "100.01", "method" to "PIX"))).andExpect(status().`is`(422))
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "200.00", "method" to "TED")))
            .andExpect(status().isCreated).andExpect(jsonPath("$.invoicePaidAmount").value("600.00"))
        // the provider settles more than what is still open -> charge rejected (simulated refund), no overpayment
        mvc.perform(webhook(paidEvent(ref, "500.00"))).andExpect(jsonPath("$.outcome").value("REJECTED"))
        mvc.perform(get("/api/v1/financial/invoices/$invoice")).andExpect(jsonPath("$.invoice.paidAmount").value("600.00"))
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "400.00", "method" to "PIX")))
            .andExpect(jsonPath("$.invoiceStatus").value("PAID"))
        assertTrue(trialBalanced())
    }

    @Test
    fun `a manual payment reusing a registered reference is rejected and changes nothing`() {
        val invoice = issueInvoice(activateSaleContract(), mwh = "5.000")
        val reference = "TED-" + UUID.randomUUID().toString().take(8)
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "100.00", "method" to "TED", "reference" to reference)))
            .andExpect(status().isCreated).andExpect(jsonPath("$.invoiceStatus").value("PARTIALLY_PAID"))
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "50.00", "method" to "TED", "reference" to reference)))
            .andExpect(status().isConflict)
            .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/duplicate-payment-reference"))
        mvc.perform(get("/api/v1/financial/invoices/$invoice")).andExpect(jsonPath("$.invoice.paidAmount").value("100.00"))
        assertTrue(trialBalanced())
    }

    @Test
    fun `simulated provider calls the webhook over HTTP with a valid signature`() {
        val invoice = issueInvoice(activateSaleContract())
        val (chargeId, _) = createCharge(invoice, "250.00")
        mvc.perform(post("/api/v1/financial/charges/$chargeId/simulate", mapOf("outcome" to "PAID"))).andExpect(status().isAccepted)
        await().atMost(Duration.ofSeconds(20)).until { count("select count(*) from payment where invoice_id = :i", "i" to invoice) == 1L }
        mvc.perform(get("/api/v1/financial/charges/$chargeId")).andExpect(jsonPath("$.status").value("CONFIRMED"))
        mvc.perform(get("/api/v1/financial/payments?invoiceId=$invoice")).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].amount").value("250.00"))
    }
}
