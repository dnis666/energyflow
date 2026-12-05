package com.energyflow.financial.it

import com.energyflow.financial.seed.SeedLoader
import org.junit.jupiter.api.MethodOrderer
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestMethodOrder
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.math.BigDecimal
import java.nio.file.Path
import java.time.LocalDate
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@TestMethodOrder(MethodOrderer.OrderAnnotation::class)
class SeedAndReportsIT : IntegrationTest() {
    @Autowired lateinit var loader: SeedLoader

    private val aurora = UUID.fromString("0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001")
    private val vertice = UUID.fromString("0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0002")
    private val seedDir: Path = Path.of(SeedAndReportsIT::class.java.getResource("/seed/test")!!.toURI())

    @Test
    @Order(1)
    fun `seed loads idempotently with a balanced ledger`() {
        val first = loader.load(seedDir)
        assertEquals(150, first.counts["invoices"])
        val posted = first.journalEntriesPosted.values.sum()
        val expected = count("select count(*) from journal_entry where org_id in (:a, :b)", "a" to aurora, "b" to vertice)
        assertTrue(posted.toLong() <= expected)
        val second = loader.load(seedDir)
        assertEquals(0, second.journalEntriesPosted.values.sum())
        assertEquals(expected, count("select count(*) from journal_entry where org_id in (:a, :b)", "a" to aurora, "b" to vertice))
        assertEquals(150, count("select count(*) from invoice where kind = 'ENERGY' and org_id in (:a, :b)", "a" to aurora, "b" to vertice))
        assertTrue(trialBalanced(aurora))
        assertTrue(trialBalanced(vertice))
        // control account (ledger AR) equals the receivables sub-ledger (open invoices + debit notes)
        for (o in listOf(aurora, vertice)) {
            val ledgerAr = jdbc.sql("select coalesce(sum(case when side='D' then amount else -amount end),0) from journal_line where org_id = :o and account_code = '1.1.02'")
                .param("o", o).query(BigDecimal::class.java).single()
            val subLedger = jdbc.sql("select coalesce(sum(amount - paid_amount),0) from invoice where org_id = :o and status in ('OPEN','PARTIALLY_PAID','OVERDUE')")
                .param("o", o).query(BigDecimal::class.java).single()
            assertEquals(0, ledgerAr.compareTo(subLedger), "AR control account must match open receivables for org $o")
        }
    }

    @Test
    @Order(2)
    fun `reports are computed from persisted data`() {
        mvc.perform(get("/api/v1/financial/ledger/trial-balance", aurora)).andExpect(status().isOk).andExpect(jsonPath("$.balanced").value(true))
        val dash = json(mvc.perform(get("/api/v1/financial/dashboard?from=2025-12&to=2026-11", aurora, "EXECUTIVE")).andExpect(status().isOk).andReturn().response.contentAsString)
        val revenueSql = jdbc.sql(
            "select coalesce(sum(case when side='C' then amount else -amount end),0) from journal_line where org_id = :o and account_code = '3.1.01' and entry_date between '2025-12-01' and '2026-11-30'",
        ).param("o", aurora).query(BigDecimal::class.java).single()
        assertEquals(0, BigDecimal(dash.get("kpis").get("revenueRecognized").asString()).compareTo(revenueSql))
        assertEquals(12, dash.get("monthly").size())
        val cashSql = jdbc.sql("select coalesce(sum(case when side='D' then amount else -amount end),0) from journal_line where org_id = :o and account_code = '1.1.01' and entry_date <= current_date")
            .param("o", aurora).query(BigDecimal::class.java).single()
        assertEquals(0, BigDecimal(dash.get("kpis").get("cashPosition").asString()).compareTo(cashSql))

        mvc.perform(get("/api/v1/financial/cash-flow?from=2026-09&to=2027-02", aurora)).andExpect(status().isOk).andExpect(jsonPath("$.length()").value(6))
        mvc.perform(get("/api/v1/financial/receivables/aging", aurora)).andExpect(status().isOk).andExpect(jsonPath("$.buckets.length()").value(5))
        mvc.perform(get("/api/v1/financial/credit-exposure/top-risk?limit=5", aurora)).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/settlements?from=2025-01&to=2026-12", aurora)).andExpect(status().isOk).andExpect(jsonPath("$[0].simulated").value(true))
        mvc.perform(get("/api/v1/financial/customers?size=5", aurora)).andExpect(status().isOk).andExpect(jsonPath("$.size").value(5))
        mvc.perform(get("/api/v1/financial/payables?status=PAID&size=3", aurora)).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/invoices?status=OVERDUE&sort=dueDate,asc", aurora)).andExpect(status().isOk)
        mvc.perform(get("/api/v1/financial/invoices?sort=hackme", aurora)).andExpect(status().`is`(422))
    }

    @Test
    @Order(3)
    fun `overdue invoices can be renegotiated into installments with late fees`() {
        val overdue = jdbc.sql("select id, customer_id from invoice where org_id = :o and kind = 'ENERGY' and status = 'OVERDUE' order by due_date limit 1")
            .param("o", vertice).query { rs, _ -> rs.getObject(1, UUID::class.java) to rs.getObject(2, UUID::class.java) }.list().firstOrNull()
            ?: jdbc.sql("select id, customer_id from invoice where org_id = :o and kind = 'ENERGY' and status = 'OVERDUE' order by due_date limit 1")
                .param("o", aurora).query { rs, _ -> rs.getObject(1, UUID::class.java) to rs.getObject(2, UUID::class.java) }.single()
        val orgOf = jdbc.sql("select org_id from invoice where id = :i").param("i", overdue.first).query(UUID::class.java).single()
        val outstanding = jdbc.sql("select amount - paid_amount from invoice where id = :i").param("i", overdue.first).query(BigDecimal::class.java).single()
        val quote = json(mvc.perform(get("/api/v1/financial/invoices/${overdue.first}/late-fee", orgOf)).andExpect(status().isOk).andReturn().response.contentAsString)
        val fee = BigDecimal(quote.get("total").asString())
        assertTrue(fee.signum() > 0)
        val res = json(
            mvc.perform(post("/api/v1/financial/installment-plans", mapOf("invoiceIds" to listOf(overdue.first), "installments" to 3, "firstDueDate" to LocalDate.now().plusDays(10).toString(), "includeLateFees" to true), orgOf))
                .andExpect(status().isCreated).andReturn().response.contentAsString,
        )
        val total = BigDecimal(res.get("total").asString())
        assertEquals(0, total.compareTo(outstanding + fee))
        val sum = res.get("installments").fold(BigDecimal.ZERO) { a, n -> a + BigDecimal(n.get("amount").asString()) }
        assertEquals(0, sum.compareTo(total))
        mvc.perform(get("/api/v1/financial/invoices/${overdue.first}", orgOf)).andExpect(jsonPath("$.invoice.status").value("RENEGOTIATED"))
        mvc.perform(post("/api/v1/financial/installment-plans", mapOf("invoiceIds" to listOf(overdue.first), "installments" to 2, "firstDueDate" to LocalDate.now().plusDays(10).toString()), orgOf))
            .andExpect(status().`is`(422))
        assertTrue(trialBalanced(orgOf))
    }

    @Test
    @Order(4)
    fun `overdue scan marks past-due receivables and emits events once`() {
        val c = activateSaleContract()
        val invoice = issueInvoice(c)
        jdbc.sql("alter table invoice disable trigger all").update()
        jdbc.sql("update invoice set due_date = current_date - 3 where id = :i").param("i", invoice).update()
        jdbc.sql("alter table invoice enable trigger all").update()
        mvc.perform(post("/api/v1/financial/receivables/overdue-scan", null)).andExpect(status().isOk).andExpect(jsonPath("$.markedOverdue").value(1))
        mvc.perform(post("/api/v1/financial/receivables/overdue-scan", null)).andExpect(jsonPath("$.markedOverdue").value(0))
        assertEquals(1, count("select count(*) from outbox_event where org_id = :o and topic = 'financial.invoice.overdue.v1'", "o" to org))
        mvc.perform(get("/api/v1/financial/receivables/aging")).andExpect(jsonPath("$.buckets[1].count").value(1))
    }
}
