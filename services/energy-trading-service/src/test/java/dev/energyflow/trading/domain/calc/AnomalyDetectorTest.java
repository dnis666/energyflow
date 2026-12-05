package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class AnomalyDetectorTest {

    private static List<BigDecimal> series(String... v) {
        return java.util.Arrays.stream(v).map(BigDecimal::new).toList();
    }

    @Test
    void spikeIsFlaggedLeaveOneOut() {
        List<BigDecimal> z = AnomalyDetector.zScores(series("100", "102", "98", "101", "99", "100", "210"), 6);
        BigDecimal spike = z.get(6);
        // others: mean 100, sample std = sqrt(10/5) = 1.4142 -> z = 110 / 1.4142 = 77.78
        assertThat(spike).isEqualByComparingTo("77.78");
        assertThat(AnomalyDetector.isAnomaly(spike, new BigDecimal("2.50"))).isTrue();
        assertThat(AnomalyDetector.isAnomaly(z.get(1), new BigDecimal("2.50"))).isFalse();
    }

    @Test
    void shortHistoryHasNoScore() {
        assertThat(AnomalyDetector.zScores(series("1", "2", "3"), 6)).containsOnlyNulls();
        assertThat(AnomalyDetector.isAnomaly(null, BigDecimal.ONE)).isFalse();
    }

    @Test
    void constantSeriesScoresZero() {
        assertThat(AnomalyDetector.zScores(series("5", "5", "5", "5"), 2)).allMatch(z -> z.signum() == 0);
    }

    @Test
    void lowOutlierHasNegativeScore() {
        List<BigDecimal> z = AnomalyDetector.zScores(series("100", "102", "98", "101", "99", "100", "35"), 6);
        assertThat(z.get(6).signum()).isNegative();
    }
}
