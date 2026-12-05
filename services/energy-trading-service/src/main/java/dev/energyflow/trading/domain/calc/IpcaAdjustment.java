package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/**
 * Annual IPCA price adjustment (simulated index).
 *
 * <pre>
 * factor    = PRODUCT over the 12 months before the adjustment month of (1 + ipca_m / 100)
 * new price = round_HALF_EVEN(price x factor, 2)
 * </pre>
 * Due when the anniversary month (adjustment month) is reached, at least 12 months after supply start,
 * and the contract has not been adjusted in that year yet.
 */
public final class IpcaAdjustment {

    private IpcaAdjustment() {
    }

    public static BigDecimal accumulatedFactor(List<BigDecimal> monthlyPct) {
        if (monthlyPct.size() != 12) {
            throw new IllegalArgumentException("IPCA accumulation requires exactly 12 monthly values, got " + monthlyPct.size());
        }
        BigDecimal factor = BigDecimal.ONE;
        for (BigDecimal pct : monthlyPct) {
            factor = factor.multiply(BigDecimal.ONE.add(pct.divide(Decimals.HUNDRED, MathContext.DECIMAL64)), MathContext.DECIMAL64);
        }
        return factor.setScale(8, Decimals.ROUNDING);
    }

    public static BigDecimal adjustedPrice(BigDecimal price, BigDecimal factor) {
        return Decimals.brl(price.multiply(factor));
    }

    /** First month of the 12-month accumulation window for an adjustment applied in {@code adjustmentMonth}. */
    public static YearMonth windowStart(YearMonth adjustmentMonth) {
        return adjustmentMonth.minusMonths(12);
    }

    public static boolean isDue(LocalDate startDate, int adjustmentMonth, Integer lastAdjustedYear, YearMonth current) {
        if (current.getMonthValue() != adjustmentMonth) {
            return false;
        }
        if (YearMonth.from(startDate).plusMonths(12).isAfter(current)) {
            return false;
        }
        return lastAdjustedYear == null || lastAdjustedYear < current.getYear();
    }
}
