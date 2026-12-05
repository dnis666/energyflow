package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.RevisionKind;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** Immutable snapshot of contract terms (proposal versions, amendments, price adjustments). */
@Entity
@Table(name = "contract_revisions")
public class ContractRevisionEntity {

    @Id
    private UUID id;
    private UUID orgId;
    private UUID contractId;
    private int revisionNo;
    @Enumerated(EnumType.STRING)
    private RevisionKind kind;
    private BigDecimal monthlyVolumeMwh;
    private BigDecimal priceBrlMwh;
    private BigDecimal flexibilityPct;
    private LocalDate startDate;
    private LocalDate endDate;
    private int termMonths;
    private LocalDate effectiveFrom;
    private String reason;
    private String createdBy;
    private Instant createdAt;

    protected ContractRevisionEntity() {
    }

    public ContractRevisionEntity(ContractEntity contract, RevisionKind kind, LocalDate effectiveFrom, String reason,
                                  String createdBy, Instant now) {
        ContractTerms t = contract.terms();
        this.id = UUID.randomUUID();
        this.orgId = contract.getOrgId();
        this.contractId = contract.getId();
        this.revisionNo = contract.getCurrentRevision();
        this.kind = kind;
        this.monthlyVolumeMwh = t.monthlyVolumeMwh();
        this.priceBrlMwh = t.priceBrlMwh();
        this.flexibilityPct = t.flexibilityPct();
        this.startDate = t.startDate();
        this.endDate = t.endDate();
        this.termMonths = t.termMonths();
        this.effectiveFrom = effectiveFrom;
        this.reason = reason;
        this.createdBy = createdBy;
        this.createdAt = now;
    }

    public ContractTerms terms() {
        return new ContractTerms(monthlyVolumeMwh, priceBrlMwh, flexibilityPct, startDate, termMonths);
    }

    public UUID getId() { return id; }
    public UUID getContractId() { return contractId; }
    public int getRevisionNo() { return revisionNo; }
    public RevisionKind getKind() { return kind; }
    public BigDecimal getMonthlyVolumeMwh() { return monthlyVolumeMwh; }
    public BigDecimal getPriceBrlMwh() { return priceBrlMwh; }
    public BigDecimal getFlexibilityPct() { return flexibilityPct; }
    public LocalDate getStartDate() { return startDate; }
    public LocalDate getEndDate() { return endDate; }
    public int getTermMonths() { return termMonths; }
    public LocalDate getEffectiveFrom() { return effectiveFrom; }
    public String getReason() { return reason; }
    public String getCreatedBy() { return createdBy; }
    public Instant getCreatedAt() { return createdAt; }
}
