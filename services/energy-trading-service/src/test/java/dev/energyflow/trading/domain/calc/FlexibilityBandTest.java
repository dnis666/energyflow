package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class FlexibilityBandTest {

    private static BigDecimal d(String v) {
        return new BigDecimal(v);
    }

    @ParameterizedTest(name = "consumed {0} -> billable {1}, deviation {2}, outside {3}")
    @CsvSource({
            "1000.000, 1000.000, 0.000, 0.000",
            "950.000, 950.000, -50.000, 0.000",
            "900.000, 900.000, -100.000, 0.000",
            "1100.000, 1100.000, 100.000, 0.000",
            "1250.000, 1100.000, 250.000, 150.000",
            "700.000, 900.000, -300.000, -200.000",
            "0.000, 900.000, -1000.000, -900.000"
    })
    void clampsConsumptionIntoTheBand(String consumed, String billable, String deviation, String outside) {
        FlexibilityBand.Result r = new FlexibilityBand(d("1000.000"), d("10.00")).apply(d(consumed));
        assertThat(r.billableMwh()).isEqualByComparingTo(billable);
        assertThat(r.deviationMwh()).isEqualByComparingTo(deviation);
        assertThat(r.outsideBandMwh()).isEqualByComparingTo(outside);
        assertThat(r.minMwh()).isEqualByComparingTo("900.000");
        assertThat(r.maxMwh()).isEqualByComparingTo("1100.000");
        assertThat(r.billableMwh().scale()).isEqualTo(3);
    }

    @Test
    void roundsBandLimitsHalfEvenToThreeDecimals() {
        FlexibilityBand band = new FlexibilityBand(d("123.457"), d("15.00"));
        assertThat(band.minMwh()).isEqualByComparingTo("104.938");
        assertThat(band.maxMwh()).isEqualByComparingTo("141.976");
    }

    @Test
    void zeroFlexibilityBillsExactlyTheContractedVolume() {
        FlexibilityBand.Result r = new FlexibilityBand(d("500.000"), d("0.00")).apply(d("530.250"));
        assertThat(r.billableMwh()).isEqualByComparingTo("500.000");
        assertThat(r.outsideBandMwh()).isEqualByComparingTo("30.250");
        assertThat(r.outsideBand()).isTrue();
        assertThat(r.deviationPct()).isEqualByComparingTo("6.05");
    }

    @Test
    void rejectsInvalidInput() {
        assertThatThrownBy(() -> new FlexibilityBand(d("-1"), d("10"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new FlexibilityBand(d("10"), d("101"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new FlexibilityBand(d("10"), d("10")).apply(d("-0.001")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
