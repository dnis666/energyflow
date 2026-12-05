package com.energyflow.financial.domain.receivables

import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.money
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.temporal.ChronoUnit

enum class InvoiceStatus { OPEN, PARTIALLY_PAID, PAID, OVERDUE, CANCELLED, RENEGOTIATED;

    val isReceivable: Boolean get() = this == OPEN || this == PARTIALLY_PAID || this == OVERDUE
}

enum class InvoiceKind { ENERGY, LATE_FEE, INSTALLMENT }

data class PaymentOutcome(val paidAmount: BigDecimal, val status: InvoiceStatus)

object ReceivableRules {
    fun outstanding(amount: BigDecimal, paid: BigDecimal): BigDecimal = (amount - paid).money()

    /**
     * Applies a payment to a receivable. Overpayment is rejected: the amount must not exceed the outstanding balance.
     * A partially paid invoice that is already past due stays OVERDUE.
     */
    fun applyPayment(
        status: InvoiceStatus,
        amount: BigDecimal,
        paid: BigDecimal,
        payment: BigDecimal,
        dueDate: LocalDate,
        today: LocalDate,
    ): PaymentOutcome {
        if (!status.isReceivable) throw BusinessRuleException("invoice-not-payable", "invoice in status $status cannot receive payments")
        if (payment.signum() <= 0) throw BusinessRuleException("invalid-payment-amount", "payment amount must be positive")
        if (payment.stripTrailingZeros().scale() > Money.SCALE) throw BusinessRuleException("invalid-payment-amount", "payment amount must have at most 2 decimals")
        val outstanding = outstanding(amount, paid)
        if (payment > outstanding) {
            throw BusinessRuleException("overpayment", "payment $payment exceeds outstanding balance $outstanding")
        }
        val newPaid = (paid + payment).money()
        val newStatus = when {
            newPaid.compareTo(amount) == 0 -> InvoiceStatus.PAID
            dueDate.isBefore(today) -> InvoiceStatus.OVERDUE
            else -> InvoiceStatus.PARTIALLY_PAID
        }
        return PaymentOutcome(newPaid, newStatus)
    }

    fun shouldBecomeOverdue(status: InvoiceStatus, dueDate: LocalDate, today: LocalDate): Boolean =
        (status == InvoiceStatus.OPEN || status == InvoiceStatus.PARTIALLY_PAID) && dueDate.isBefore(today)
}

data class LateFee(val daysLate: Long, val fine: BigDecimal, val interest: BigDecimal) {
    val total: BigDecimal get() = (fine + interest).money()
}

/**
 * Simplified late-payment charge: 2% fine (multa) on the overdue principal plus 1% per month interest (juros de mora)
 * pro rata die on a 30-day month, i.e. principal x 1% x days / 30. Each component is rounded to cents with HALF_EVEN.
 * Simple interest, no compounding, no IPCA correction. This is a documented simplification, not legal advice.
 */
object LateFeeCalculator {
    val FINE_RATE: BigDecimal = BigDecimal("0.02")
    val MONTHLY_INTEREST_RATE: BigDecimal = BigDecimal("0.01")

    fun calculate(principal: BigDecimal, dueDate: LocalDate, paidOrAsOf: LocalDate): LateFee {
        val days = ChronoUnit.DAYS.between(dueDate, paidOrAsOf)
        if (days <= 0 || principal.signum() <= 0) return LateFee(0, Money.ZERO, Money.ZERO)
        val fine = (principal * FINE_RATE).money()
        val interest = principal.multiply(MONTHLY_INTEREST_RATE).multiply(BigDecimal.valueOf(days))
            .divide(BigDecimal(30), Money.SCALE, Money.ROUNDING)
        return LateFee(days, fine, interest)
    }
}

enum class AgingBucket(val label: String) {
    NOT_DUE("a vencer"), DAYS_0_30("0-30"), DAYS_31_60("31-60"), DAYS_61_90("61-90"), DAYS_90_PLUS("90+");

    companion object {
        fun of(dueDate: LocalDate, asOf: LocalDate): AgingBucket {
            val days = ChronoUnit.DAYS.between(dueDate, asOf)
            return when {
                days < 0 -> NOT_DUE
                days <= 30 -> DAYS_0_30
                days <= 60 -> DAYS_31_60
                days <= 90 -> DAYS_61_90
                else -> DAYS_90_PLUS
            }
        }
    }
}

data class Installment(val number: Int, val dueDate: LocalDate, val amount: BigDecimal)

object InstallmentPlanner {
    /** Equal installments rounded down to the cent; the last installment absorbs the remainder so the sum is exact. */
    fun split(total: BigDecimal, count: Int, firstDueDate: LocalDate): List<Installment> {
        if (count !in 1..36) throw BusinessRuleException("invalid-installments", "installments must be between 1 and 36")
        val normalized = total.money()
        if (normalized.signum() <= 0) throw BusinessRuleException("invalid-installment-total", "total must be positive")
        val base = normalized.divide(BigDecimal(count), Money.SCALE, RoundingMode.DOWN)
        if (base.signum() <= 0) throw BusinessRuleException("invalid-installments", "total too small for $count installments")
        return (1..count).map { n ->
            val amount = if (n < count) base else (normalized - base * BigDecimal(count - 1)).money()
            Installment(n, firstDueDate.plusMonths((n - 1).toLong()), amount)
        }
    }
}
