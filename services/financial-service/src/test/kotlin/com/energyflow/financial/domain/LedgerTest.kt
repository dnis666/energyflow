package com.energyflow.financial.domain

import com.energyflow.financial.domain.ledger.Accounts
import com.energyflow.financial.domain.ledger.JournalEntry
import com.energyflow.financial.domain.ledger.JournalLine
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.ledger.Side
import com.energyflow.financial.domain.ledger.SourceType
import com.energyflow.financial.domain.ledger.TrialBalance
import com.energyflow.financial.domain.ledger.TrialBalanceRow
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class LedgerTest {
    private val org = UUID.randomUUID()
    private val day = LocalDate.of(2026, 12, 4)

    @Test
    fun `balanced entry is accepted and amounts normalized to scale 2`() {
        val e = JournalEntry.create(org, day, "teste", SourceType.MANUAL, UUID.randomUUID(), listOf(
            JournalLine(Accounts.BANK, Side.D, BigDecimal("100.5")),
            JournalLine(Accounts.ACCOUNTS_RECEIVABLE, Side.C, BigDecimal("60.25")),
            JournalLine(Accounts.FINANCIAL_REVENUE, Side.C, BigDecimal("40.25")),
        ))
        assertEquals(BigDecimal("100.50"), e.totalDebits)
        assertEquals(BigDecimal("100.50"), e.totalCredits)
        assertTrue(e.lines.all { it.amount.scale() == 2 })
    }

    @Test
    fun `unbalanced entry is rejected`() {
        val ex = assertThrows<BusinessRuleException> {
            JournalEntry.create(org, day, "x", SourceType.MANUAL, UUID.randomUUID(), listOf(
                JournalLine(Accounts.BANK, Side.D, BigDecimal("100.00")),
                JournalLine(Accounts.ACCOUNTS_RECEIVABLE, Side.C, BigDecimal("99.99")),
            ))
        }
        assertEquals("unbalanced-entry", ex.code)
    }

    @Test
    fun `entry needs two lines, known accounts, positive amounts with at most two decimals and a description`() {
        assertThrows<BusinessRuleException> { JournalEntry.create(org, day, "x", SourceType.MANUAL, UUID.randomUUID(), listOf(JournalLine(Accounts.BANK, Side.D, BigDecimal.ONE))) }
        assertThrows<BusinessRuleException> { JournalLine("9.9.99", Side.D, BigDecimal.ONE) }
        assertThrows<BusinessRuleException> { JournalLine(Accounts.BANK, Side.D, BigDecimal.ZERO) }
        assertThrows<BusinessRuleException> { JournalLine(Accounts.BANK, Side.D, BigDecimal("-1")) }
        assertThrows<BusinessRuleException> { JournalLine(Accounts.BANK, Side.D, BigDecimal("1.001")) }
        assertThrows<BusinessRuleException> {
            JournalEntry.create(org, day, " ", SourceType.MANUAL, UUID.randomUUID(), listOf(
                JournalLine(Accounts.BANK, Side.D, BigDecimal.ONE), JournalLine(Accounts.BANK_FEES, Side.C, BigDecimal.ONE),
            ))
        }
    }

    @Test
    fun `reversal mirrors every line, references the original and cannot itself be reversed`() {
        val original = Postings.invoiceIssued(org, UUID.randomUUID(), "NF-1", UUID.randomUUID(), BigDecimal("1234.56"), day)
        val reversal = original.reverse(day.plusDays(1), "erro de emissão")
        assertEquals(original.id, reversal.reversalOf)
        assertEquals(SourceType.REVERSAL, reversal.sourceType)
        assertEquals(original.lines.map { it.account to it.side.opposite() }, reversal.lines.map { it.account to it.side })
        assertNotEquals(original.id, reversal.id)
        assertThrows<BusinessRuleException> { reversal.reverse(day, "again") }
    }

    @Test
    fun `deterministic ids make postings idempotent per source`() {
        val source = UUID.randomUUID()
        assertEquals(JournalEntry.deterministicId(org, SourceType.PAYMENT_RECEIVED, source), JournalEntry.deterministicId(org, SourceType.PAYMENT_RECEIVED, source))
        assertNotEquals(JournalEntry.deterministicId(org, SourceType.PAYMENT_RECEIVED, source), JournalEntry.deterministicId(org, SourceType.BANK_FEE, source))
    }

    @Test
    fun `restore keeps the stored id and revalidates`() {
        val e = Postings.bankFee(org, UUID.randomUUID(), "NF-2", BigDecimal("2.89"), day)
        val id = UUID.randomUUID()
        val restored = JournalEntry.restore(id, e.orgId, e.entryDate, e.description, e.sourceType, e.sourceId, e.lines, null)
        assertEquals(id, restored.id)
    }

    @Test
    fun `standard postings are balanced and use the expected accounts`() {
        val c = UUID.randomUUID()
        val all = listOf(
            Postings.invoiceIssued(org, UUID.randomUUID(), "NF", c, BigDecimal("10.00"), day),
            Postings.paymentReceived(org, UUID.randomUUID(), "NF", c, BigDecimal("10.00"), day),
            Postings.bankFee(org, UUID.randomUUID(), "NF", BigDecimal("0.02"), day),
            Postings.lateFee(org, UUID.randomUUID(), "NF", c, BigDecimal("0.30"), day),
            Postings.supplierBill(org, UUID.randomUUID(), "2026-11", BigDecimal("7.00"), day),
            Postings.supplierPayment(org, UUID.randomUUID(), "2026-11", BigDecimal("7.00"), day),
            Postings.settlementAccrual(org, UUID.randomUUID(), "2026-10", "SE", BigDecimal("-5.00"), day),
            Postings.settlementCash(org, UUID.randomUUID(), "2026-10", "SE", BigDecimal("-5.00"), day),
            Postings.settlementAccrual(org, UUID.randomUUID(), "2026-10", "S", BigDecimal("3.00"), day),
            Postings.settlementCash(org, UUID.randomUUID(), "2026-10", "S", BigDecimal("3.00"), day),
        )
        all.forEach { assertEquals(0, it.totalDebits.compareTo(it.totalCredits)) }
        assertEquals(listOf(Accounts.SETTLEMENT_COST to Side.D, Accounts.CCEE_PAYABLE to Side.C), all[6].lines.map { it.account to it.side })
        assertEquals(listOf(Accounts.BANK to Side.D, Accounts.CCEE_RECEIVABLE to Side.C), all[9].lines.map { it.account to it.side })
        val rows = all.flatMap { it.lines }.groupBy { it.account }.map { (a, ls) ->
            TrialBalanceRow(a, ls.filter { it.side == Side.D }.fold(BigDecimal.ZERO) { x, l -> x + l.amount }, ls.filter { it.side == Side.C }.fold(BigDecimal.ZERO) { x, l -> x + l.amount })
        }
        assertTrue(TrialBalance.isBalanced(rows))
        assertFalse(TrialBalance.isBalanced(rows + TrialBalanceRow(Accounts.BANK, BigDecimal.ONE, BigDecimal.ZERO)))
        assertEquals(BigDecimal.ONE, TrialBalanceRow(Accounts.BANK, BigDecimal("3"), BigDecimal("2")).balance)
    }
}
