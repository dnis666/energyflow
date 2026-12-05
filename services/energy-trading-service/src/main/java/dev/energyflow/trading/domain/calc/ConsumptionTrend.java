package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;

/**
 * Over-consumption risk. Ordinary least squares over the last N monthly consumptions (x = 0..n-1) projects the next
 * month: projected = intercept + slope x n. The contract is flagged when the projection exceeds the upper flexibility
 * limit (contracted x (1 + flex%)).
 */
public final class ConsumptionTrend {

    private ConsumptionTrend() {
    }

    public static Optional<Projection> project(List<BigDecimal> consumptionsOldestFirst, int minMonths,
                                               BigDecimal contractedMwh, BigDecimal flexibilityPct) {
        int n = consumptionsOldestFirst.size();
        if (n < Math.max(2, minMonths)) {
            return Optional.empty();
        }
        double sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        for (int i = 0; i < n; i++) {
            double y = consumptionsOldestFirst.get(i).doubleValue();
            sumX += i;
            sumY += y;
            sumXY += i * y;
            sumXX += (double) i * i;
        }
        double slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        double intercept = (sumY - slope * sumX) / n;
        BigDecimal projected = Decimals.mwh(BigDecimal.valueOf(Math.max(0, intercept + slope * n)));
        BigDecimal upper = new FlexibilityBand(contractedMwh, flexibilityPct).maxMwh();
        return Optional.of(new Projection(projected, Decimals.mwh(BigDecimal.valueOf(slope)), upper,
                projected.compareTo(upper) > 0, Decimals.percentOf(projected, Decimals.mwh(contractedMwh))));
    }

    public record Projection(BigDecimal projectedMwh, BigDecimal slopeMwhPerMonth, BigDecimal upperLimitMwh,
                             boolean likelyToExceed, BigDecimal projectedPctOfContracted) {
    }
}
