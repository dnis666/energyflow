package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;

/**
 * Take-or-pay flexibility band of a sale contract for one month.
 *
 * <pre>
 * min        = contracted x (1 - flex%)
 * max        = contracted x (1 + flex%)
 * billable   = clamp(consumed, min, max)
 * deviation  = consumed - contracted
 * outside    = consumed - billable   (> 0 above band, < 0 below band, 0 inside)
 * </pre>
 */
public record FlexibilityBand(BigDecimal contractedMwh, BigDecimal flexibilityPct) {

    public FlexibilityBand {
        if (contractedMwh == null || contractedMwh.signum() < 0) {
            throw new IllegalArgumentException("contracted volume must be >= 0");
        }
        if (flexibilityPct == null || flexibilityPct.signum() < 0 || flexibilityPct.compareTo(Decimals.HUNDRED) > 0) {
            throw new IllegalArgumentException("flexibility must be within [0, 100]");
        }
    }

    public BigDecimal minMwh() {
        return Decimals.mwh(contractedMwh.multiply(BigDecimal.ONE.subtract(Decimals.fraction(flexibilityPct))));
    }

    public BigDecimal maxMwh() {
        return Decimals.mwh(contractedMwh.multiply(BigDecimal.ONE.add(Decimals.fraction(flexibilityPct))));
    }

    public Result apply(BigDecimal consumedMwh) {
        if (consumedMwh == null || consumedMwh.signum() < 0) {
            throw new IllegalArgumentException("consumption must be >= 0");
        }
        BigDecimal consumed = Decimals.mwh(consumedMwh);
        BigDecimal min = minMwh();
        BigDecimal max = maxMwh();
        BigDecimal billable = consumed.compareTo(min) < 0 ? min : consumed.compareTo(max) > 0 ? max : consumed;
        BigDecimal contracted = Decimals.mwh(contractedMwh);
        return new Result(consumed, contracted, min, max, billable, consumed.subtract(contracted),
                consumed.subtract(billable), Decimals.percentOf(consumed.subtract(contracted), contracted));
    }

    public record Result(BigDecimal consumedMwh, BigDecimal contractedMwh, BigDecimal minMwh, BigDecimal maxMwh,
                         BigDecimal billableMwh, BigDecimal deviationMwh, BigDecimal outsideBandMwh,
                         BigDecimal deviationPct) {

        public boolean outsideBand() {
            return outsideBandMwh.signum() != 0;
        }
    }
}
