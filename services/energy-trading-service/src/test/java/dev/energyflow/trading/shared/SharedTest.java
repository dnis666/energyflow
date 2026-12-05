package dev.energyflow.trading.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.shared.error.BadRequestException;
import dev.energyflow.trading.shared.web.PageRequests;
import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Sort;

class SharedTest {

    @Test
    void decimalsRoundHalfEven() {
        assertThat(Decimals.brl(new BigDecimal("2.345"))).isEqualByComparingTo("2.34");
        assertThat(Decimals.brl(new BigDecimal("2.355"))).isEqualByComparingTo("2.36");
        assertThat(Decimals.mwh(new BigDecimal("1.0005"))).isEqualByComparingTo("1.000");
        assertThat(Decimals.percentOf(BigDecimal.ONE, BigDecimal.ZERO)).isNull();
        assertThat(Decimals.percentOf(new BigDecimal("1"), new BigDecimal("3"))).isEqualByComparingTo("33.33");
    }

    @Test
    void competenceParsing() {
        assertThat(Competence.parse("2026-11", "x")).isEqualTo(YearMonth.of(2026, 11));
        assertThatThrownBy(() -> Competence.parse("2026-13", "x")).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> Competence.parse(null, "x")).isInstanceOf(BadRequestException.class);
        assertThat(Competence.format(java.time.LocalDate.of(2026, 1, 1))).isEqualTo("2026-01");
    }

    @Test
    void pageRequestsWhitelistSorting() {
        var p = PageRequests.of(1, 50, "code,desc", Map.of("code", "code"), Sort.by("id"));
        assertThat(p.getPageNumber()).isEqualTo(1);
        assertThat(p.getSort().getOrderFor("code").getDirection()).isEqualTo(Sort.Direction.DESC);
        assertThatThrownBy(() -> PageRequests.of(0, 20, "password", Map.of("code", "code"), Sort.by("id")))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> PageRequests.of(0, 500, null, Map.of(), Sort.by("id"))).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> PageRequests.of(-1, 5, null, Map.of(), Sort.by("id"))).isInstanceOf(BadRequestException.class);
    }
}
