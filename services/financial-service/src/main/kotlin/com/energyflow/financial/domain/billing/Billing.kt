package com.energyflow.financial.domain.billing

import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Competence
import com.energyflow.financial.domain.Money
import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth

/**
 * Invoice amount = billableMwh (3 decimals) x priceBrlMwh (2 decimals).
 * The exact product has 5 decimals and is rounded once to cents with HALF_EVEN (banker's rounding),
 * which is the same rule used by the seed generator (integer kWh x cents/MWh / 1000, half-even).
 */
object EnergyInvoiceCalculator {
    fun amount(billableMwh: BigDecimal, priceBrlMwh: BigDecimal): BigDecimal {
        if (billableMwh.signum() < 0) throw BusinessRuleException("negative-volume", "billable volume cannot be negative")
        if (priceBrlMwh.signum() <= 0) throw BusinessRuleException("invalid-price", "price must be positive")
        return billableMwh.multiply(priceBrlMwh).setScale(Money.SCALE, Money.ROUNDING)
    }
}

data class ScheduleSlot(val competence: YearMonth, val plannedIssueDate: LocalDate, val plannedDueDate: LocalDate)

object BillingCalendar {
    /** Competence M is invoiced on [billingDay] of month M+1 and due [paymentTermDays] later. */
    fun slot(competence: YearMonth, billingDay: Int, paymentTermDays: Int): ScheduleSlot {
        require(billingDay in 1..28) { "billingDay must be between 1 and 28" }
        require(paymentTermDays >= 0) { "paymentTermDays must be >= 0" }
        val issue = competence.plusMonths(1).atDay(billingDay)
        return ScheduleSlot(competence, issue, issue.plusDays(paymentTermDays.toLong()))
    }

    fun slots(startDate: LocalDate, endDate: LocalDate, billingDay: Int, paymentTermDays: Int): List<ScheduleSlot> =
        Competence.range(YearMonth.from(startDate), YearMonth.from(endDate)).map { slot(it, billingDay, paymentTermDays) }
}
