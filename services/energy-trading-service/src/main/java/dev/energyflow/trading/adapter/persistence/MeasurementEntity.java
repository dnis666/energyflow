package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.calc.FlexibilityBand;
import dev.energyflow.trading.domain.model.Submarket;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "consumption_measurements")
public class MeasurementEntity {

    @Id
    private UUID id;
    private UUID orgId;
    private UUID contractId;
    private UUID customerId;
    private UUID consumerUnitId;
    private LocalDate competence;
    private BigDecimal consumedMwh;
    private BigDecimal contractedMwh;
    private BigDecimal minMwh;
    private BigDecimal maxMwh;
    private BigDecimal billableMwh;
    private BigDecimal deviationMwh;
    private BigDecimal outsideBandMwh;
    private BigDecimal priceBrlMwh;
    @Enumerated(EnumType.STRING)
    private Submarket submarket;
    private String source;
    private boolean syntheticAnomaly;
    private String createdBy;
    private Instant createdAt;

    protected MeasurementEntity() {
    }

    public MeasurementEntity(UUID id, ContractEntity contract, UUID consumerUnitId, LocalDate competence,
                             FlexibilityBand.Result r, BigDecimal price, String source, String createdBy, Instant now) {
        this.id = id;
        this.orgId = contract.getOrgId();
        this.contractId = contract.getId();
        this.customerId = contract.getCustomerId();
        this.consumerUnitId = consumerUnitId;
        this.competence = competence;
        this.consumedMwh = r.consumedMwh();
        this.contractedMwh = r.contractedMwh();
        this.minMwh = r.minMwh();
        this.maxMwh = r.maxMwh();
        this.billableMwh = r.billableMwh();
        this.deviationMwh = r.deviationMwh();
        this.outsideBandMwh = r.outsideBandMwh();
        this.priceBrlMwh = price;
        this.submarket = contract.getSubmarket();
        this.source = source;
        this.createdBy = createdBy;
        this.createdAt = now;
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public UUID getContractId() { return contractId; }
    public UUID getCustomerId() { return customerId; }
    public UUID getConsumerUnitId() { return consumerUnitId; }
    public LocalDate getCompetence() { return competence; }
    public BigDecimal getConsumedMwh() { return consumedMwh; }
    public BigDecimal getContractedMwh() { return contractedMwh; }
    public BigDecimal getMinMwh() { return minMwh; }
    public BigDecimal getMaxMwh() { return maxMwh; }
    public BigDecimal getBillableMwh() { return billableMwh; }
    public BigDecimal getDeviationMwh() { return deviationMwh; }
    public BigDecimal getOutsideBandMwh() { return outsideBandMwh; }
    public BigDecimal getPriceBrlMwh() { return priceBrlMwh; }
    public Submarket getSubmarket() { return submarket; }
    public String getSource() { return source; }
    public boolean isSyntheticAnomaly() { return syntheticAnomaly; }
    public String getCreatedBy() { return createdBy; }
    public Instant getCreatedAt() { return createdAt; }
}
