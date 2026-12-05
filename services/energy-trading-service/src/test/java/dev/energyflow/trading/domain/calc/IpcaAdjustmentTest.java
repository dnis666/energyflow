package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.Test;

class IpcaAdjustmentTest {

    @Test
    void compoundsTwelveMonthlyRates() {
        List<BigDecimal> rates = Collections.nCopies(12, new BigDecimal("0.5"));
        // 1.005^12 = 1.0616778118645...
        assertThat(IpcaAdjustment.accumulatedFactor(rates)).isEqualByComparingTo("1.06167781");
    }

    @Test
    void adjustedPriceIsRoundedHalfEvenToCents() {
        assertThat(IpcaAdjustment.adjustedPrice(new BigDecimal("200.00"), new BigDecimal("1.04500000")))
                .isEqualByComparingTo("209.00");
        // 100.00 x 1.00125 = 100.125 -> 100.12 (half-even)
        assertThat(IpcaAdjustment.adjustedPrice(new BigDecimal("100.00"), new BigDecimal("1.00125")))
                .isEqualByComparingTo("100.12");
    }

    @Test
    void requiresExactlyTwelveMonths() {
        assertThatThrownBy(() -> IpcaAdjustment.accumulatedFactor(List.of(BigDecimal.ONE)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void dueOnlyOnAnniversaryAfterFirstYearAndOncePerYear() {
        LocalDate start = LocalDate.of(2025, 3, 1);
        assertThat(IpcaAdjustment.isDue(start, 3, null, YearMonth.of(2026, 3))).isTrue();
        assertThat(IpcaAdjustment.isDue(start, 3, null, YearMonth.of(2025, 3))).isFalse();
        assertThat(IpcaAdjustment.isDue(start, 3, null, YearMonth.of(2026, 4))).isFalse();
        assertThat(IpcaAdjustment.isDue(start, 3, 2026, YearMonth.of(2026, 3))).isFalse();
        assertThat(IpcaAdjustment.isDue(start, 3, 2026, YearMonth.of(2027, 3))).isTrue();
        assertThat(IpcaAdjustment.windowStart(YearMonth.of(2026, 3))).isEqualTo(YearMonth.of(2025, 3));
    }
}
