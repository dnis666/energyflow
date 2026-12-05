package dev.energyflow.trading.adapter.web.dto;

import dev.energyflow.trading.adapter.persistence.ContractAuditEntity;
import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.ContractRevisionEntity;
import dev.energyflow.trading.adapter.persistence.MeasurementEntity;
import dev.energyflow.trading.application.ContractService;
import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.RevisionKind;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

public final class ContractDtos {

    private ContractDtos() {
    }

    public record ContractResponse(UUID id, String code, ContractType type, ContractStatus status, UUID customerId,
                                   UUID supplierId, String counterpartyName, String counterpartyDocument,
                                   Submarket submarket, String energySource, LocalDate startDate, LocalDate endDate,
                                   int termMonths, BigDecimal monthlyVolumeMwh, BigDecimal priceBrlMwh,
                                   BigDecimal flexibilityPct, BigDecimal totalValueBrl, String priceIndex,
                                   int adjustmentMonth, Integer lastAdjustedYear, int billingDay, int paymentTermDays,
                                   UUID renewalOfId, UUID originOpportunityId, int currentRevision, String createdBy,
                                   String approvedBy, Instant approvedAt, Instant activatedAt, Instant terminatedAt,
                                   String terminationReason, long version, Instant createdAt, Instant updatedAt) {

        public static ContractResponse of(ContractEntity c) {
            return new ContractResponse(c.getId(), c.getCode(), c.getType(), c.getStatus(), c.getCustomerId(),
                    c.getSupplierId(), c.getCounterpartyName(), c.getCounterpartyDocument(), c.getSubmarket(),
                    c.getEnergySource(), c.getStartDate(), c.getEndDate(), c.getTermMonths(),
                    Decimals.mwh(c.getMonthlyVolumeMwh()), Decimals.brl(c.getPriceBrlMwh()),
                    Decimals.pct(c.getFlexibilityPct()), c.totalValueBrl(), c.getPriceIndex(), c.getAdjustmentMonth(),
                    c.getLastAdjustedYear(), c.getBillingDay(), c.getPaymentTermDays(), c.getRenewalOfId(),
                    c.getOriginOpportunityId(), c.getCurrentRevision(), c.getCreatedBy(), c.getApprovedBy(),
                    c.getApprovedAt(), c.getActivatedAt(), c.getTerminatedAt(), c.getTerminationReason(),
                    c.getVersion(), c.getCreatedAt(), c.getUpdatedAt());
        }
    }

    public record ContractSummary(UUID id, String code, ContractType type, ContractStatus status,
                                  String counterpartyName, Submarket submarket, LocalDate startDate, LocalDate endDate,
                                  BigDecimal monthlyVolumeMwh, BigDecimal priceBrlMwh, BigDecimal flexibilityPct,
                                  BigDecimal totalValueBrl) {

        public static ContractSummary of(ContractEntity c) {
            return new ContractSummary(c.getId(), c.getCode(), c.getType(), c.getStatus(), c.getCounterpartyName(),
                    c.getSubmarket(), c.getStartDate(), c.getEndDate(), Decimals.mwh(c.getMonthlyVolumeMwh()),
                    Decimals.brl(c.getPriceBrlMwh()), Decimals.pct(c.getFlexibilityPct()), c.totalValueBrl());
        }
    }

    public record RevisionResponse(int revisionNo, RevisionKind kind, BigDecimal monthlyVolumeMwh, BigDecimal priceBrlMwh,
                                   BigDecimal flexibilityPct, LocalDate startDate, LocalDate endDate, int termMonths,
                                   LocalDate effectiveFrom, String reason, String createdBy, Instant createdAt) {

        public static RevisionResponse of(ContractRevisionEntity r) {
            return new RevisionResponse(r.getRevisionNo(), r.getKind(), Decimals.mwh(r.getMonthlyVolumeMwh()),
                    Decimals.brl(r.getPriceBrlMwh()), Decimals.pct(r.getFlexibilityPct()), r.getStartDate(),
                    r.getEndDate(), r.getTermMonths(), r.getEffectiveFrom(), r.getReason(), r.getCreatedBy(),
                    r.getCreatedAt());
        }
    }

    public record AuditResponse(long id, String action, ContractStatus fromStatus, ContractStatus toStatus, String actor,
                                String detail, String correlationId, Instant occurredAt) {

        public static AuditResponse of(ContractAuditEntity a) {
            return new AuditResponse(a.getId(), a.getAction(), a.getFromStatus(), a.getToStatus(), a.getActor(),
                    a.getDetail(), a.getCorrelationId(), a.getOccurredAt());
        }
    }

    public record MeasurementResponse(UUID id, UUID contractId, UUID customerId, UUID consumerUnitId, String competence,
                                      BigDecimal consumedMwh, BigDecimal contractedMwh, BigDecimal minMwh,
                                      BigDecimal maxMwh, BigDecimal billableMwh, BigDecimal deviationMwh,
                                      BigDecimal deviationPct, BigDecimal outsideBandMwh, BigDecimal priceBrlMwh,
                                      String source, Instant createdAt) {

        public static MeasurementResponse of(MeasurementEntity m) {
            return new MeasurementResponse(m.getId(), m.getContractId(), m.getCustomerId(), m.getConsumerUnitId(),
                    Competence.format(m.getCompetence()), Decimals.mwh(m.getConsumedMwh()),
                    Decimals.mwh(m.getContractedMwh()), Decimals.mwh(m.getMinMwh()), Decimals.mwh(m.getMaxMwh()),
                    Decimals.mwh(m.getBillableMwh()), Decimals.mwh(m.getDeviationMwh()),
                    Decimals.percentOf(m.getDeviationMwh(), m.getContractedMwh()), Decimals.mwh(m.getOutsideBandMwh()),
                    Decimals.brl(m.getPriceBrlMwh()), m.getSource(), m.getCreatedAt());
        }
    }

    public record ConsumptionPoint(String competence, BigDecimal contractedMwh, BigDecimal consumedMwh,
                                   BigDecimal billableMwh, BigDecimal minMwh, BigDecimal maxMwh, BigDecimal deviationMwh,
                                   BigDecimal deviationPct, BigDecimal outsideBandMwh, BigDecimal zScore, boolean anomaly) {
    }

    public record PriceAdjustmentResponse(boolean due, String reason, String competence, String windowStart,
                                          String windowEnd, BigDecimal factor, BigDecimal currentPriceBrlMwh,
                                          BigDecimal adjustedPriceBrlMwh, boolean simulatedIndex) {

        public static PriceAdjustmentResponse of(ContractService.PriceAdjustmentPreview p) {
            return new PriceAdjustmentResponse(p.due(), p.reason(), p.competence().toString(), p.windowStart().toString(),
                    p.windowEnd().toString(), p.factor(), Decimals.brl(p.oldPriceBrlMwh()),
                    Decimals.brl(p.newPriceBrlMwh()), true);
        }
    }
}
