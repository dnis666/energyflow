package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/**
 * Consumption anomaly flag: z = (x - mean) / stddev, where mean and the sample standard deviation are computed over the
 * contract's OTHER months (leave-one-out, so an outlier does not mask itself). |z| &gt;= threshold flags an anomaly.
 * Needs at least {@code minHistory} other months; otherwise z is null.
 */
public final class AnomalyDetector {

    private AnomalyDetector() {
    }

    public static List<BigDecimal> zScores(List<BigDecimal> series, int minHistory) {
        int n = series.size();
        double[] values = series.stream().mapToDouble(BigDecimal::doubleValue).toArray();
        double total = 0, totalSq = 0;
        for (double v : values) {
            total += v;
            totalSq += v * v;
        }
        List<BigDecimal> result = new ArrayList<>(n);
        int others = n - 1;
        for (double x : values) {
            if (others < Math.max(2, minHistory)) {
                result.add(null);
                continue;
            }
            double mean = (total - x) / others;
            double variance = ((totalSq - x * x) - others * mean * mean) / (others - 1);
            double std = Math.sqrt(Math.max(variance, 0));
            result.add(std == 0 ? (x == mean ? BigDecimal.ZERO.setScale(2) : null)
                    : BigDecimal.valueOf((x - mean) / std).setScale(2, Decimals.ROUNDING));
        }
        return result;
    }

    public static boolean isAnomaly(BigDecimal z, BigDecimal threshold) {
        return z != null && z.abs().compareTo(threshold) >= 0;
    }
}
