package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class ConsumptionTrendTest {

    private static List<BigDecimal> series(String... v) {
        return java.util.Arrays.stream(v).map(BigDecimal::new).toList();
    }

    @Test
    void risingTrendAboveUpperLimitIsFlagged() {
        var p = ConsumptionTrend.project(series("1000", "1030", "1060", "1090", "1120", "1150"), 3,
                new BigDecimal("1000.000"), new BigDecimal("10.00")).orElseThrow();
        assertThat(p.slopeMwhPerMonth()).isEqualByComparingTo("30.000");
        assertThat(p.projectedMwh()).isEqualByComparingTo("1180.000");
        assertThat(p.upperLimitMwh()).isEqualByComparingTo("1100.000");
        assertThat(p.likelyToExceed()).isTrue();
        assertThat(p.projectedPctOfContracted()).isEqualByComparingTo("118.00");
    }

    @Test
    void stableConsumptionInsideBandIsNotFlagged() {
        var p = ConsumptionTrend.project(series("1000", "990", "1010", "1000"), 3, new BigDecimal("1000"),
                new BigDecimal("10")).orElseThrow();
        assertThat(p.likelyToExceed()).isFalse();
    }

    @Test
    void needsMinimumHistory() {
        assertThat(ConsumptionTrend.project(series("1000", "2000"), 3, BigDecimal.TEN, BigDecimal.ONE)).isEmpty();
    }

    @Test
    void projectionNeverNegative() {
        var p = ConsumptionTrend.project(series("300", "200", "100", "0"), 3, new BigDecimal("100"), BigDecimal.TEN)
                .orElseThrow();
        assertThat(p.projectedMwh()).isEqualByComparingTo("0");
    }
}
