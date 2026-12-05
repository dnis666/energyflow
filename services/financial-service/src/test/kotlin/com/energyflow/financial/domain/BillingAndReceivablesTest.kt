package com.energyflow.financial.domain

import com.energyflow.financial.domain.billing.BillingCalendar
import com.energyflow.financial.domain.billing.EnergyInvoiceCalculator
import com.energyflow.financial.domain.receivables.AgingBucket
import com.energyflow.financial.domain.receivables.InstallmentPlanner
import com.energyflow.financial.domain.receivables.InvoiceStatus
import com.energyflow.financial.domain.receivables.LateFeeCalculator
import com.energyflow.financial.domain.receivables.ReceivableRules
import com.energyflow.financial.domain.reporting.FinancialMetrics
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class BillingAndReceivablesTest {

    @ParameterizedTest
    @CsvSource(
        "850.000, 212.40, 180540.00",
        "271.496, 188.36, 51138.99",   // matches the seed generator (half-even on integer kWh x cents)
        "0.125, 0.20, 0.02",           // 0.025 -> 0.02 (half-even rounds to even)
        "0.375, 0.20, 0.08",           // 0.075 -> 0.08
        "0.000, 100.00, 0.00",
    )
    fun `energy amount is billable MWh times price rounded half-even once`(mwh: String, price: String, expected: String) {
        assertEquals(BigDecimal(expected), EnergyInvoiceCalculator.amount(BigDecimal(mwh), BigDecimal(price)))
    }

    @Test
    fun `negative volume or non-positive price is rejected`() {
        assertThrows<BusinessRuleException> { EnergyInvoiceCalculator.amount(BigDecimal("-1"), BigDecimal.TEN) }
        assertThrows<BusinessRuleException> { EnergyInvoiceCalculator.amount(BigDecimal.ONE, BigDecimal.ZERO) }
    }

    @Test
    fun `billing calendar issues on billing day of next month and adds payment term`() {
        val slot = BillingCalendar.slot(YearMonth.of(2026, 12), 10, 15)
        assertEquals(LocalDate.of(2027, 1, 10), slot.plannedIssueDate)
        assertEquals(LocalDate.of(2027, 1, 25), slot.plannedDueDate)
        val slots = BillingCalendar.slots(LocalDate.of(2027, 1, 1), LocalDate.of(2028, 12, 31), 5, 10)
        assertEquals(24, slots.size)
        assertThrows<IllegalArgumentException> { BillingCalendar.slot(YearMonth.of(2026, 1), 31, 10) }
    }

    @Test
    fun `competence parsing and ranges`() {
        assertEquals(YearMonth.of(2026, 2), Competence.parse("2026-02"))
        assertThrows<BusinessRuleException> { Competence.parse("2026-13") }
        assertEquals(listOf("2026-11", "2026-12", "2027-01"), Competence.range(YearMonth.of(2026, 11), YearMonth.of(2027, 1)).map { Competence.format(it) })
        assertTrue(Competence.range(YearMonth.of(2027, 1), YearMonth.of(2026, 1)).isEmpty())
        assertEquals("2026-12", Competence.of(LocalDate.of(2026, 12, 4)))
    }

    @Test
    fun `money helpers`() {
        assertEquals(BigDecimal("1.00"), Money.of("1"))
        assertEquals(BigDecimal("2.00"), Money.of(2))
        assertEquals("10.12", Money.format(BigDecimal("10.125")))
        assertEquals(BigDecimal("3.30"), listOf(BigDecimal("1.1"), BigDecimal("2.2")).sumMoney())
        assertTrue(BigDecimal.ONE.isPositive())
        assertEquals("1.500", Energy.format(Energy.of("1.5")))
    }

    private val due = LocalDate.of(2026, 11, 10)

    @Test
    fun `partial payment before due date leaves invoice partially paid`() {
        val r = ReceivableRules.applyPayment(InvoiceStatus.OPEN, BigDecimal("1000.00"), BigDecimal.ZERO, BigDecimal("400.00"), due, due.minusDays(1))
        assertEquals(InvoiceStatus.PARTIALLY_PAID, r.status)
        assertEquals(BigDecimal("400.00"), r.paidAmount)
    }

    @Test
    fun `full payment marks invoice paid and partial past due stays overdue`() {
        val paid = ReceivableRules.applyPayment(InvoiceStatus.OVERDUE, BigDecimal("1000.00"), BigDecimal("400.00"), BigDecimal("600.00"), due, due.plusDays(5))
        assertEquals(InvoiceStatus.PAID, paid.status)
        val partial = ReceivableRules.applyPayment(InvoiceStatus.OVERDUE, BigDecimal("1000.00"), BigDecimal.ZERO, BigDecimal("10.00"), due, due.plusDays(5))
        assertEquals(InvoiceStatus.OVERDUE, partial.status)
    }

    @Test
    fun `overpayment, non-positive, sub-cent and payments on closed invoices are rejected`() {
        assertEquals("overpayment", assertThrows<BusinessRuleException> {
            ReceivableRules.applyPayment(InvoiceStatus.OPEN, BigDecimal("100.00"), BigDecimal("90.00"), BigDecimal("10.01"), due, due)
        }.code)
        assertThrows<BusinessRuleException> { ReceivableRules.applyPayment(InvoiceStatus.OPEN, BigDecimal("100.00"), BigDecimal.ZERO, BigDecimal.ZERO, due, due) }
        assertThrows<BusinessRuleException> { ReceivableRules.applyPayment(InvoiceStatus.OPEN, BigDecimal("100.00"), BigDecimal.ZERO, BigDecimal("0.001"), due, due) }
        assertThrows<BusinessRuleException> { ReceivableRules.applyPayment(InvoiceStatus.PAID, BigDecimal("100.00"), BigDecimal("100.00"), BigDecimal("1.00"), due, due) }
        assertThrows<BusinessRuleException> { ReceivableRules.applyPayment(InvoiceStatus.CANCELLED, BigDecimal("100.00"), BigDecimal.ZERO, BigDecimal("1.00"), due, due) }
    }

    @Test
    fun `overdue transition only for open or partially paid past due invoices`() {
        assertTrue(ReceivableRules.shouldBecomeOverdue(InvoiceStatus.OPEN, due, due.plusDays(1)))
        assertTrue(ReceivableRules.shouldBecomeOverdue(InvoiceStatus.PARTIALLY_PAID, due, due.plusDays(1)))
        assertFalse(ReceivableRules.shouldBecomeOverdue(InvoiceStatus.OPEN, due, due))
        assertFalse(ReceivableRules.shouldBecomeOverdue(InvoiceStatus.PAID, due, due.plusDays(30)))
        assertFalse(ReceivableRules.shouldBecomeOverdue(InvoiceStatus.OVERDUE, due, due.plusDays(30)))
    }

    @Test
    fun `late fee is 2 percent fine plus 1 percent a month pro rata die`() {
        val fee = LateFeeCalculator.calculate(BigDecimal("10000.00"), due, due.plusDays(15))
        assertEquals(15, fee.daysLate)
        assertEquals(BigDecimal("200.00"), fee.fine)
        assertEquals(BigDecimal("50.00"), fee.interest)
        assertEquals(BigDecimal("250.00"), fee.total)
        val odd = LateFeeCalculator.calculate(BigDecimal("333.33"), due, due.plusDays(7))
        assertEquals(BigDecimal("6.67"), odd.fine)          // 6.6666 -> 6.67
        assertEquals(BigDecimal("0.78"), odd.interest)      // 0.77777 -> 0.78
    }

    @Test
    fun `no late fee when paid on or before due date`() {
        assertEquals(BigDecimal("0.00"), LateFeeCalculator.calculate(BigDecimal("100.00"), due, due).total)
        assertEquals(BigDecimal("0.00"), LateFeeCalculator.calculate(BigDecimal("100.00"), due, due.minusDays(3)).total)
        assertEquals(BigDecimal("0.00"), LateFeeCalculator.calculate(BigDecimal.ZERO, due, due.plusDays(3)).total)
    }

    @ParameterizedTest
    @CsvSource("-1, NOT_DUE", "0, DAYS_0_30", "30, DAYS_0_30", "31, DAYS_31_60", "60, DAYS_31_60", "61, DAYS_61_90", "90, DAYS_61_90", "91, DAYS_90_PLUS")
    fun `aging buckets`(daysPastDue: Long, bucket: AgingBucket) {
        assertEquals(bucket, AgingBucket.of(due, due.plusDays(daysPastDue)))
    }

    @Test
    fun `installments split evenly and last absorbs rounding`() {
        val parts = InstallmentPlanner.split(BigDecimal("1000.00"), 3, LocalDate.of(2027, 1, 15))
        assertEquals(listOf("333.33", "333.33", "333.34"), parts.map { it.amount.toPlainString() })
        assertEquals(BigDecimal("1000.00"), parts.fold(BigDecimal.ZERO) { a, p -> a + p.amount })
        assertEquals(LocalDate.of(2027, 3, 15), parts.last().dueDate)
        val single = InstallmentPlanner.split(BigDecimal("10.01"), 1, LocalDate.of(2027, 1, 1))
        assertEquals(BigDecimal("10.01"), single.single().amount)
        val many = InstallmentPlanner.split(BigDecimal("100.00"), 36, LocalDate.of(2027, 1, 31))
        assertEquals(BigDecimal("100.00"), many.fold(BigDecimal.ZERO) { a, p -> a + p.amount })
        assertEquals(LocalDate.of(2027, 2, 28), many[1].dueDate)
    }

    @Test
    fun `invalid installment requests are rejected`() {
        assertThrows<BusinessRuleException> { InstallmentPlanner.split(BigDecimal("100.00"), 0, LocalDate.now()) }
        assertThrows<BusinessRuleException> { InstallmentPlanner.split(BigDecimal("100.00"), 37, LocalDate.now()) }
        assertThrows<BusinessRuleException> { InstallmentPlanner.split(BigDecimal.ZERO, 2, LocalDate.now()) }
        assertThrows<BusinessRuleException> { InstallmentPlanner.split(BigDecimal("0.05"), 10, LocalDate.now()) }
    }

    @Test
    fun `dso and percentages`() {
        assertEquals(BigDecimal("45.0"), FinancialMetrics.dso(BigDecimal("150.00"), BigDecimal("300.00"), 90))
        assertNull(FinancialMetrics.dso(BigDecimal.TEN, BigDecimal.ZERO, 90))
        assertEquals(BigDecimal("12.50"), FinancialMetrics.percentage(BigDecimal("1"), BigDecimal("8")))
        assertNull(FinancialMetrics.percentage(BigDecimal.ONE, BigDecimal.ZERO))
    }
}
