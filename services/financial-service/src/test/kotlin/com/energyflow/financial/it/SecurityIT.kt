package com.energyflow.financial.it

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.content
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.util.UUID

class SecurityIT : IntegrationTest() {

    @Test
    fun `unauthenticated requests get 401 problem json while health and openapi are public`() {
        mvc.perform(MockMvcRequestBuilders.get("/api/v1/financial/invoices")).andExpect(status().isUnauthorized)
            .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
        mvc.perform(MockMvcRequestBuilders.get("/actuator/health/liveness")).andExpect(status().isOk)
        mvc.perform(MockMvcRequestBuilders.get("/actuator/health/readiness")).andExpect(status().isOk)
        mvc.perform(MockMvcRequestBuilders.get("/api/v1/financial/openapi.json")).andExpect(status().isOk).andExpect(jsonPath("$.openapi").exists())
    }

    @Test
    fun `another tenant cannot see or act on resources (404, never 403)`() {
        val c = activateSaleContract()
        val invoice = issueInvoice(c)
        val entry = jdbc.sql("select id from journal_entry where source_id = :i").param("i", invoice).query(UUID::class.java).single()
        val other = UUID.randomUUID()
        mvc.perform(get("/api/v1/financial/invoices/$invoice", other)).andExpect(status().isNotFound)
        mvc.perform(get("/api/v1/financial/invoices", other)).andExpect(jsonPath("$.total").value(0))
        mvc.perform(get("/api/v1/financial/customers/${c.customerId}", other)).andExpect(status().isNotFound)
        mvc.perform(get("/api/v1/financial/customers/${c.customerId}/credit-exposure", other)).andExpect(status().isNotFound)
        mvc.perform(get("/api/v1/financial/ledger/entries/$entry", other)).andExpect(status().isNotFound)
        mvc.perform(post("/api/v1/financial/ledger/entries/$entry/reversal", mapOf("reason" to "x"), other)).andExpect(status().isNotFound)
        mvc.perform(post("/api/v1/financial/invoices/$invoice/payments", mapOf("amount" to "1.00", "method" to "TED"), other)).andExpect(status().isNotFound)
        mvc.perform(post("/api/v1/financial/invoices/$invoice/charges", mapOf("method" to "PIX"), other)).andExpect(status().isNotFound)
        mvc.perform(post("/api/v1/financial/invoices", mapOf("contractId" to c.contractId.toString(), "competence" to "2026-09", "billableMwh" to "1.000"), other))
            .andExpect(status().isNotFound)
        mvc.perform(get("/api/v1/financial/invoices/$invoice")).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/invoices")).andExpect(jsonPath("$.total").value(1))
    }

    @Test
    fun `role matrix`() {
        val c = activateSaleContract()
        val body = mapOf("contractId" to c.contractId.toString(), "competence" to "2026-08", "billableMwh" to "1.000")
        for (role in listOf("EXECUTIVE", "AUDITOR", "SALES_REPRESENTATIVE", "ENERGY_TRADER", "CUSTOMER_SUCCESS")) {
            mvc.perform(post("/api/v1/financial/invoices", body, roles = *arrayOf(role))).andExpect(status().isForbidden)
        }
        for (role in listOf("EXECUTIVE", "AUDITOR", "FINANCIAL_ANALYST", "ADMIN")) {
            mvc.perform(get("/api/v1/financial/invoices", org, role)).andExpect(status().isOk)
            mvc.perform(get("/api/v1/financial/dashboard", org, role)).andExpect(status().isOk)
        }
        for (role in listOf("SALES_REPRESENTATIVE", "SALES_MANAGER", "ENERGY_TRADER", "CUSTOMER_SUCCESS")) {
            mvc.perform(get("/api/v1/financial/invoices", org, role)).andExpect(status().isForbidden)
        }
        mvc.perform(get("/api/v1/financial/audit-log", org, "AUDITOR")).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/audit-log", org, "ADMIN")).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/audit-log", org, "FINANCIAL_ANALYST")).andExpect(status().isForbidden)
        mvc.perform(get("/api/v1/financial/audit-log", org, "EXECUTIVE")).andExpect(status().isForbidden)
        mvc.perform(post("/api/v1/financial/invoices", body, roles = *arrayOf("ADMIN"))).andExpect(status().isCreated)
    }

    @Test
    fun `audit trail records actions with hashes and correlation id and is append-only`() {
        val c = activateSaleContract()
        mvc.perform(post("/api/v1/financial/invoices", mapOf("contractId" to c.contractId.toString(), "competence" to "2026-07", "billableMwh" to "2.000"))
            .header("X-Correlation-Id", "audit-corr-1")).andExpect(status().isCreated)
        mvc.perform(get("/api/v1/financial/audit-log?action=INVOICE_ISSUED", org, "AUDITOR"))
            .andExpect(jsonPath("$.total").value(1))
            .andExpect(jsonPath("$.items[0].actor").value(userIdFor("FINANCIAL_ANALYST")))
            .andExpect(jsonPath("$.items[0].correlationId").value("audit-corr-1"))
            .andExpect(jsonPath("$.items[0].afterHash").isNotEmpty)
        assertThrows<Exception> { jdbc.sql("update audit_log set actor = 'x' where org_id = :o").param("o", org).update() }
        assertThrows<Exception> { jdbc.sql("delete from audit_log where org_id = :o").param("o", org).update() }
    }
}
