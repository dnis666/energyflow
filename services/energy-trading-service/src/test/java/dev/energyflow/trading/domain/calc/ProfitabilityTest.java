package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.domain.calc.Profitability.VolumePrice;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class ProfitabilityTest {

    private static BigDecimal d(String v) {
        return new BigDecimal(v);
    }

    @Test
    void revenueIsBillableTimesPriceRoundedToCents() {
        assertThat(Profitability.revenue(d("1100.000"), d("212.40"))).isEqualByComparingTo("233640.00");
        // 0.125 x 0.10 = 0.0125 -> 0.01 (half-even)
        assertThat(Profitability.revenue(d("0.125"), d("0.10"))).isEqualByComparingTo("0.01");
    }

    @Test
    void weightedAveragePurchasePrice() {
        BigDecimal wapp = Profitability.weightedAveragePrice(List.of(new VolumePrice(d("100.000"), d("150.00")),
                new VolumePrice(d("300.000"), d("170.00"))));
        assertThat(wapp).isEqualByComparingTo("165.000000");
        assertThat(Profitability.weightedAveragePrice(List.of())).isNull();
    }

    @Test
    void acquisitionCostUsesWappThenFallsBackToPld() {
        assertThat(Profitability.acquisitionCost(d("10.000"), d("165.00"), d("300.00"))).isEqualByComparingTo("1650.00");
        assertThat(Profitability.acquisitionCost(d("10.000"), null, d("300.00"))).isEqualByComparingTo("3000.00");
        assertThatThrownBy(() -> Profitability.acquisitionCost(d("1"), null, null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void grossMarginAndPercent() {
        BigDecimal margin = Profitability.grossMargin(d("233640.00"), d("181500.00"));
        assertThat(margin).isEqualByComparingTo("52140.00");
        assertThat(Profitability.marginPct(margin, d("233640.00"))).isEqualByComparingTo("22.32");
        assertThat(Profitability.marginPct(margin, BigDecimal.ZERO)).isNull();
    }

    @Test
    void settlementCostOfEnergyOutsideTheBand() {
        assertThat(Profitability.settlementCost(d("150.000"), d("250.00"))).isEqualByComparingTo("37500.00");
        assertThat(Profitability.settlementCost(d("-200.000"), d("250.00"))).isEqualByComparingTo("-50000.00");
    }

    @Test
    void exposureIsNetPositionTimesPld() {
        assertThat(Profitability.exposure(d("1000.000"), d("1200.000"), d("150.00"))).isEqualByComparingTo("-30000.00");
        assertThat(Profitability.exposure(d("1000.000"), d("800.000"), d("150.00"))).isEqualByComparingTo("30000.00");
    }

    @Test
    void portfolioResult() {
        Profitability.PortfolioResult r = Profitability.portfolio(d("1000000.00"), d("700000.00"), d("-50000.00"));
        assertThat(r.resultBrl()).isEqualByComparingTo("250000.00");
        assertThat(r.resultPct()).isEqualByComparingTo("25.00");
    }
}
