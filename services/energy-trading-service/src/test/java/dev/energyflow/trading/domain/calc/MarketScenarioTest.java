package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.domain.model.Submarket;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

class MarketScenarioTest {

    @Test
    void appliesPldAndVolumeShocks() {
        var result = MarketScenario.simulate(List.of(
                        new MarketScenario.Position(Submarket.SE, new BigDecimal("1000.000"), new BigDecimal("1200.000"), new BigDecimal("150.00")),
                        new MarketScenario.Position(Submarket.NE, new BigDecimal("500.000"), new BigDecimal("300.000"), new BigDecimal("100.00"))),
                new BigDecimal("20.00"), new BigDecimal("10.00"));
        var se = result.submarkets().get(0);
        assertThat(se.baseExposureBrl()).isEqualByComparingTo("-30000.00");
        assertThat(se.shockedSoldMwh()).isEqualByComparingTo("1320.000");
        assertThat(se.shockedPldBrlMwh()).isEqualByComparingTo("180.00");
        assertThat(se.shockedExposureBrl()).isEqualByComparingTo("-57600.00");
        assertThat(se.impactBrl()).isEqualByComparingTo("-27600.00");
        var ne = result.submarkets().get(1);
        assertThat(ne.baseExposureBrl()).isEqualByComparingTo("20000.00");
        assertThat(ne.shockedExposureBrl()).isEqualByComparingTo("20400.00");
        assertThat(result.impactBrl()).isEqualByComparingTo("-27200.00");
    }

    @Test
    void zeroShockHasNoImpact() {
        var result = MarketScenario.simulate(List.of(new MarketScenario.Position(Submarket.S, BigDecimal.TEN,
                BigDecimal.ONE, BigDecimal.TEN)), BigDecimal.ZERO, BigDecimal.ZERO);
        assertThat(result.impactBrl()).isEqualByComparingTo("0");
    }

    @Test
    void rejectsShocksBelowMinus100() {
        assertThatThrownBy(() -> MarketScenario.simulate(List.of(), new BigDecimal("-101"), BigDecimal.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
