package com.energyflow.financial.it

import org.junit.jupiter.api.Test
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.time.Instant
import java.time.LocalDate
import kotlin.test.assertEquals

class ReconciliationIT : IntegrationTest() {

    private fun pay(amount: String, reference: String) {
        val invoice = issueInvoice(activateSaleContract(), mwh = "5.000")
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to amount, "method" to "PIX", "reference" to reference)))
            .andExpect(status().isCreated)
    }

    @Test
    fun `imported statement is classified into matched, missing and mismatched`() {
        pay("100.00", "REF-A")
        pay("200.00", "REF-B")
        pay("300.00", "REF-C")
        val today = LocalDate.now()
        val now = Instant.now().toString()
        val lines = listOf(
            mapOf("providerReference" to "REF-A", "amount" to "100.00", "paidAt" to now),
            mapOf("providerReference" to "REF-B", "amount" to "199.90", "paidAt" to now),
            mapOf("providerReference" to "REF-X", "amount" to "50.00", "paidAt" to now),
        )
        val res = mvc.perform(post("/api/v1/financial/reconciliation/statements", mapOf("periodFrom" to today.minusDays(1).toString(), "periodTo" to today.toString(), "lines" to lines)))
            .andExpect(status().isCreated)
            .andExpect(jsonPath("$.summary.MATCHED").value(1))
            .andExpect(jsonPath("$.summary.AMOUNT_MISMATCH").value(1))
            .andExpect(jsonPath("$.summary.MISSING_AT_PROVIDER").value(1))
            .andExpect(jsonPath("$.summary.MISSING_IN_LEDGER").value(1))
            .andReturn().response.contentAsString
        val id = json(res).get("statementId").asString()
        mvc.perform(get("/api/v1/financial/reconciliation/statements/$id?result=AMOUNT_MISMATCH"))
            .andExpect(jsonPath("$.items.total").value(1))
            .andExpect(jsonPath("$.items.items[0].providerReference").value("REF-B"))
            .andExpect(jsonPath("$.items.items[0].ledgerAmount").value("200.00"))
            .andExpect(jsonPath("$.items.items[0].providerAmount").value("199.90"))
        assertEquals(1, count("select count(*) from payment where org_id = :o and reconciled", "o" to org))
        mvc.perform(get("/api/v1/financial/reconciliation/statements")).andExpect(jsonPath("$[0].discrepancies").value(3))
    }

    @Test
    fun `simulated statement injects deliberate discrepancies`() {
        repeat(3) { pay("10.00", "SIM-$it") }
        val today = LocalDate.now()
        mvc.perform(post("/api/v1/financial/reconciliation/statements/simulate", mapOf("periodFrom" to today.toString(), "periodTo" to today.toString())))
            .andExpect(status().isCreated)
            .andExpect(jsonPath("$.source").value("SIMULATED"))
            .andExpect(jsonPath("$.summary.MATCHED").value(3))
            .andExpect(jsonPath("$.summary.MISSING_IN_LEDGER").value(2))
    }
}
