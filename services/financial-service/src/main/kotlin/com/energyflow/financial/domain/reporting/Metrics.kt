package com.energyflow.financial.domain.reporting

import java.math.BigDecimal
import java.math.RoundingMode

object FinancialMetrics {
    /** DSO = receivables outstanding / revenue of the period x days of the period. Null when there is no revenue. */
    fun dso(receivables: BigDecimal, revenue: BigDecimal, days: Long): BigDecimal? {
        if (revenue.signum() <= 0 || days <= 0) return null
        return receivables.multiply(BigDecimal.valueOf(days)).divide(revenue, 1, RoundingMode.HALF_EVEN)
    }

    /** Ratio as a percentage with two decimals; null when the denominator is zero. */
    fun percentage(numerator: BigDecimal, denominator: BigDecimal): BigDecimal? {
        if (denominator.signum() == 0) return null
        return numerator.multiply(BigDecimal(100)).divide(denominator, 2, RoundingMode.HALF_EVEN)
    }
}
