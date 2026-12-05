package com.energyflow.financial.it

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import org.springframework.transaction.support.TransactionTemplate
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LedgerIT : IntegrationTest() {
    @Autowired lateinit var tx: TransactionTemplate

    private fun anyEntryId(): UUID {
        val c = activateSaleContract()
        val invoice = issueInvoice(c)
        return jdbc.sql("select id from journal_entry where org_id = :org and source_id = :inv").param("org", org).param("inv", invoice)
            .query(UUID::class.java).single()
    }

    @Test
    fun `database rejects UPDATE and DELETE on ledger rows`() {
        val entry = anyEntryId()
        assertThrows<Exception> { jdbc.sql("update journal_line set amount = amount + 1 where entry_id = :id").param("id", entry).update() }
            .also { assertTrue(it.message!!.contains("immutable")) }
        assertThrows<Exception> { jdbc.sql("delete from journal_line where entry_id = :id").param("id", entry).update() }
        assertThrows<Exception> { jdbc.sql("update journal_entry set description = 'x' where id = :id").param("id", entry).update() }
        assertThrows<Exception> { jdbc.sql("delete from journal_entry where id = :id").param("id", entry).update() }
        assertThrows<Exception> { jdbc.sql("truncate journal_line").update() }
    }

    @Test
    fun `database rejects an unbalanced entry at commit (deferred constraint trigger)`() {
        val id = UUID.randomUUID()
        val ex = assertThrows<Exception> {
            tx.executeWithoutResult {
                jdbc.sql("insert into journal_entry (id, org_id, entry_date, description, source_type, source_id, created_by) values (:id, :org, current_date, 'bad', 'MANUAL', :id, 'test')")
                    .param("id", id).param("org", org).update()
                jdbc.sql("insert into journal_line (entry_id, org_id, entry_date, account_code, side, amount) values (:id, :org, current_date, '1.1.01', 'D', 100.00)")
                    .param("id", id).param("org", org).update()
                jdbc.sql("insert into journal_line (entry_id, org_id, entry_date, account_code, side, amount) values (:id, :org, current_date, '3.1.01', 'C', 99.99)")
                    .param("id", id).param("org", org).update()
            }
        }
        assertTrue(generateSequence<Throwable>(ex) { it.cause }.any { it.message?.contains("unbalanced journal entry") == true })
        assertEquals(0, count("select count(*) from journal_entry where id = :id", "id" to id))
    }

    @Test
    fun `database rejects an entry without lines`() {
        val id = UUID.randomUUID()
        assertThrows<Exception> {
            tx.executeWithoutResult {
                jdbc.sql("insert into journal_entry (id, org_id, entry_date, description, source_type, source_id, created_by) values (:id, :org, current_date, 'empty', 'MANUAL', :id, 'test')")
                    .param("id", id).param("org", org).update()
            }
        }
        assertEquals(0, count("select count(*) from journal_entry where id = :id", "id" to id))
    }

    @Test
    fun `reversal creates a mirrored entry once and the trial balance nets to zero`() {
        val entry = anyEntryId()
        val res = mvc.perform(post("/api/v1/financial/ledger/entries/$entry/reversal", mapOf("reason" to "emissão em duplicidade")))
            .andExpect(status().isCreated)
            .andExpect(jsonPath("$.reversalOf").value(entry.toString()))
            .andExpect(jsonPath("$.sourceType").value("REVERSAL"))
            .andReturn().response.contentAsString
        val reversalId = json(res).get("id").asString()
        mvc.perform(post("/api/v1/financial/ledger/entries/$entry/reversal", mapOf("reason" to "de novo")))
            .andExpect(status().isConflict).andExpect(jsonPath("$.type").value("https://energyflow.example/problems/already-reversed"))
        mvc.perform(post("/api/v1/financial/ledger/entries/$reversalId/reversal", mapOf("reason" to "estorno do estorno")))
            .andExpect(status().`is`(422))
        mvc.perform(get("/api/v1/financial/ledger/entries/$entry")).andExpect(status().isOk).andExpect(jsonPath("$.reversedBy").value(reversalId))
        mvc.perform(get("/api/v1/financial/ledger/trial-balance"))
            .andExpect(status().isOk).andExpect(jsonPath("$.balanced").value(true))
        val revenue = jdbc.sql("select coalesce(sum(case when side='C' then amount else -amount end),0) from journal_line where org_id = :org and account_code = '3.1.01'")
            .param("org", org).query(java.math.BigDecimal::class.java).single()
        assertEquals(0, revenue.signum())
    }

    @Test
    fun `manual entries must balance`() {
        val lines = listOf(mapOf("account" to "1.1.01", "side" to "D", "amount" to "10.00"), mapOf("account" to "4.2.01", "side" to "C", "amount" to "9.00"))
        mvc.perform(post("/api/v1/financial/ledger/entries", mapOf("description" to "ajuste", "lines" to lines)))
            .andExpect(status().`is`(422)).andExpect(jsonPath("$.type").value("https://energyflow.example/problems/unbalanced-entry"))
        val ok = listOf(mapOf("account" to "4.2.01", "side" to "D", "amount" to "10.00"), mapOf("account" to "1.1.01", "side" to "C", "amount" to "10.00"))
        mvc.perform(post("/api/v1/financial/ledger/entries", mapOf("description" to "tarifa avulsa", "lines" to ok)))
            .andExpect(status().isCreated).andExpect(jsonPath("$.totalDebits").value("10.00"))
        mvc.perform(get("/api/v1/financial/ledger/entries?sourceType=MANUAL")).andExpect(status().isOk).andExpect(jsonPath("$.total").value(1))
        mvc.perform(get("/api/v1/financial/accounts")).andExpect(status().isOk).andExpect(jsonPath("$.length()").value(10))
        assertTrue(trialBalanced())
    }
}
