package dev.energyflow.trading.adapter.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.error.ConflictException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ContractEntityTest {

    private static final Instant NOW = Instant.parse("2026-12-04T12:00:00Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 4);

    static ContractEntity contract(ContractStatus status, LocalDate start, int months) {
        return new ContractEntity(UUID.randomUUID(), UUID.randomUUID(), "CV-1", ContractType.SALE, UUID.randomUUID(), null,
                "Cliente", "00.000.000/0001-00", Submarket.SE, "CONVENCIONAL",
                new ContractTerms(new BigDecimal("100"), new BigDecimal("200"), new BigDecimal("10"), start, months),
                "IPCA", 10, 15, status, null, null, "creator", NOW);
    }

    @Test
    void approvalActivatesWhenSupplyAlreadyStarted() {
        ContractEntity c = contract(ContractStatus.PENDING_APPROVAL, LocalDate.of(2026, 12, 1), 12);
        assertThat(c.approve("approver", TODAY, NOW)).isEqualTo(ContractStatus.ACTIVE);
        assertThat(c.getActivatedAt()).isEqualTo(NOW);
        assertThat(c.getApprovedBy()).isEqualTo("approver");
    }

    @Test
    void approvalOfFutureContractStaysApprovedUntilStartDate() {
        ContractEntity c = contract(ContractStatus.PENDING_APPROVAL, LocalDate.of(2027, 1, 1), 12);
        assertThat(c.approve("approver", TODAY, NOW)).isEqualTo(ContractStatus.APPROVED);
        assertThatThrownBy(() -> c.activate(TODAY, NOW)).isInstanceOf(ConflictException.class);
        c.activate(LocalDate.of(2027, 1, 1), NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.ACTIVE);
    }

    @Test
    void draftCannotBeApprovedDirectly() {
        ContractEntity c = contract(ContractStatus.DRAFT, LocalDate.of(2026, 12, 1), 12);
        assertThatThrownBy(() -> c.approve("x", TODAY, NOW)).isInstanceOf(ConflictException.class);
    }

    @Test
    void negotiatingAPendingContractSendsItBackToDraftAndBumpsRevision() {
        ContractEntity c = contract(ContractStatus.PENDING_APPROVAL, LocalDate.of(2027, 1, 1), 12);
        c.negotiate(new ContractTerms(new BigDecimal("120"), new BigDecimal("190"), new BigDecimal("5"),
                LocalDate.of(2027, 2, 1), 24), NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.DRAFT);
        assertThat(c.getCurrentRevision()).isEqualTo(2);
        assertThat(c.getEndDate()).isEqualTo(LocalDate.of(2029, 1, 31));
        assertThat(c.getAdjustmentMonth()).isEqualTo(2);
    }

    @Test
    void activeContractsCannotBeRenegotiatedButCanBeAmended() {
        ContractEntity c = contract(ContractStatus.ACTIVE, LocalDate.of(2026, 1, 1), 12);
        assertThatThrownBy(() -> c.negotiate(c.terms(), NOW)).isInstanceOf(ConflictException.class);
        c.amend(new BigDecimal("150"), new BigDecimal("210"), new BigDecimal("10"), NOW);
        assertThat(c.getMonthlyVolumeMwh()).isEqualByComparingTo("150");
        assertThat(c.getStartDate()).isEqualTo(LocalDate.of(2026, 1, 1));
    }

    @Test
    void expirationRequiresEndDatePassed() {
        ContractEntity c = contract(ContractStatus.ACTIVE, LocalDate.of(2025, 12, 1), 12);
        assertThatThrownBy(() -> c.expire(LocalDate.of(2026, 11, 30), NOW)).isInstanceOf(ConflictException.class);
        c.expire(TODAY, NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.EXPIRED);
        assertThatThrownBy(() -> c.terminate("late", NOW)).isInstanceOf(ConflictException.class);
    }

    @Test
    void terminationRecordsReason() {
        ContractEntity c = contract(ContractStatus.ACTIVE, LocalDate.of(2026, 1, 1), 24);
        c.terminate("Inadimplência", NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.TERMINATED);
        assertThat(c.getTerminationReason()).isEqualTo("Inadimplência");
        assertThat(c.getTerminatedAt()).isEqualTo(NOW);
    }

    @Test
    void rejectReturnsToDraft() {
        ContractEntity c = contract(ContractStatus.PENDING_APPROVAL, LocalDate.of(2027, 1, 1), 12);
        c.reject(NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.DRAFT);
        assertThatThrownBy(() -> c.reject(NOW)).isInstanceOf(ConflictException.class);
        c.submit("creator", NOW);
        assertThat(c.getStatus()).isEqualTo(ContractStatus.PENDING_APPROVAL);
    }

    @Test
    void priceAdjustmentOnlyForActive() {
        ContractEntity c = contract(ContractStatus.APPROVED, LocalDate.of(2027, 1, 1), 12);
        assertThatThrownBy(() -> c.adjustPrice(BigDecimal.TEN, 2027, NOW)).isInstanceOf(ConflictException.class);
    }
}
