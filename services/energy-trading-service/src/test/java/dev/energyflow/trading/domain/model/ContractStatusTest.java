package dev.energyflow.trading.domain.model;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ContractStatusTest {

    @ParameterizedTest
    @CsvSource({
            "DRAFT, PENDING_APPROVAL, true", "DRAFT, ACTIVE, false", "DRAFT, APPROVED, false",
            "PENDING_APPROVAL, APPROVED, true", "PENDING_APPROVAL, ACTIVE, true", "PENDING_APPROVAL, DRAFT, true",
            "PENDING_APPROVAL, TERMINATED, false", "APPROVED, ACTIVE, true", "APPROVED, TERMINATED, true",
            "APPROVED, EXPIRED, false", "ACTIVE, EXPIRED, true", "ACTIVE, TERMINATED, true", "ACTIVE, DRAFT, false",
            "EXPIRED, ACTIVE, false", "TERMINATED, ACTIVE, false"
    })
    void transitions(ContractStatus from, ContractStatus to, boolean allowed) {
        assertThat(from.canTransitionTo(to)).isEqualTo(allowed);
    }

    @Test
    void termsDeriveEndDateAndTotalValue() {
        ContractTerms t = new ContractTerms(new BigDecimal("850"), new BigDecimal("212.4"), new BigDecimal("10"),
                LocalDate.of(2027, 1, 1), 24);
        assertThat(t.endDate()).isEqualTo(LocalDate.of(2028, 12, 31));
        assertThat(t.totalValueBrl()).isEqualByComparingTo("4332960.00");
        assertThat(t.monthlyVolumeMwh().scale()).isEqualTo(3);
        assertThat(t.priceBrlMwh().scale()).isEqualTo(2);
        assertThat(new ContractTerms(BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE, LocalDate.of(2024, 2, 1), 1).endDate())
                .isEqualTo(LocalDate.of(2024, 2, 29));
    }
}
