package dev.energyflow.trading.application;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.MeasurementEntity;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.time.Instant;

/** Payloads of the events this service publishes (see packages/event-contracts). */
public final class EventPayloads {

    private EventPayloads() {
    }

    public record Counterparty(String id, String name, String document) {
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ContractActivated(String contractId, String code, String type, Counterparty counterparty,
                                    String submarket, String startDate, String endDate, BigDecimal monthlyVolumeMwh,
                                    BigDecimal priceBrlMwh, BigDecimal flexibilityPct, int billingDay,
                                    int paymentTermDays, String opportunityId) {

        public static ContractActivated of(ContractEntity c) {
            String counterpartyId = String.valueOf(c.getCustomerId() != null ? c.getCustomerId() : c.getSupplierId());
            return new ContractActivated(c.getId().toString(), c.getCode(), c.getType().name(),
                    new Counterparty(counterpartyId, c.getCounterpartyName(), c.getCounterpartyDocument()),
                    c.getSubmarket().name(), c.getStartDate().toString(), c.getEndDate().toString(),
                    Decimals.mwh(c.getMonthlyVolumeMwh()), Decimals.brl(c.getPriceBrlMwh()),
                    Decimals.pct(c.getFlexibilityPct()), c.getBillingDay(), c.getPaymentTermDays(),
                    c.getOriginOpportunityId() != null ? c.getOriginOpportunityId().toString() : null);
        }
    }

    public record ContractTerminated(String contractId, String terminatedAt, String reason) {

        public static ContractTerminated of(ContractEntity c, Instant at) {
            return new ContractTerminated(c.getId().toString(), at.toString(), c.getTerminationReason());
        }
    }

    public record ConsumptionMeasured(String measurementId, String contractId, String customerId, String competence,
                                      BigDecimal consumedMwh, BigDecimal contractedMwh, BigDecimal billableMwh,
                                      BigDecimal deviationMwh, BigDecimal priceBrlMwh, BigDecimal minMwh,
                                      BigDecimal maxMwh, String submarket, String consumerUnitId) {

        public static ConsumptionMeasured of(MeasurementEntity m) {
            return new ConsumptionMeasured(m.getId().toString(), m.getContractId().toString(),
                    m.getCustomerId().toString(), Competence.format(m.getCompetence()), Decimals.mwh(m.getConsumedMwh()),
                    Decimals.mwh(m.getContractedMwh()), Decimals.mwh(m.getBillableMwh()),
                    Decimals.mwh(m.getDeviationMwh()), Decimals.brl(m.getPriceBrlMwh()), Decimals.mwh(m.getMinMwh()),
                    Decimals.mwh(m.getMaxMwh()), m.getSubmarket().name(),
                    m.getConsumerUnitId() != null ? m.getConsumerUnitId().toString() : null);
        }
    }
}
