package dev.energyflow.trading.shared;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** Scale conventions: energy MWh scale 3, money BRL scale 2, percentages scale 2, all HALF_EVEN. */
public final class Decimals {

    public static final int ENERGY_SCALE = 3;
    public static final int MONEY_SCALE = 2;
    public static final int PCT_SCALE = 2;
    public static final RoundingMode ROUNDING = RoundingMode.HALF_EVEN;
    public static final BigDecimal HUNDRED = new BigDecimal("100");
    /** Internal precision for intermediate ratios before the final rounding. */
    public static final int INTERNAL_SCALE = 10;

    private Decimals() {
    }

    public static BigDecimal mwh(BigDecimal v) {
        return v == null ? null : v.setScale(ENERGY_SCALE, ROUNDING);
    }

    public static BigDecimal brl(BigDecimal v) {
        return v == null ? null : v.setScale(MONEY_SCALE, ROUNDING);
    }

    public static BigDecimal pct(BigDecimal v) {
        return v == null ? null : v.setScale(PCT_SCALE, ROUNDING);
    }

    public static BigDecimal zeroIfNull(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v;
    }

    /** a / b * 100 with PCT scale, or null when b is zero. */
    public static BigDecimal percentOf(BigDecimal a, BigDecimal b) {
        if (b == null || b.signum() == 0) {
            return null;
        }
        return a.multiply(HUNDRED).divide(b, PCT_SCALE, ROUNDING);
    }

    /** Fraction from a percentage, e.g. 10.00 -> 0.1000. */
    public static BigDecimal fraction(BigDecimal pct) {
        return pct.divide(HUNDRED, INTERNAL_SCALE, ROUNDING);
    }
}
