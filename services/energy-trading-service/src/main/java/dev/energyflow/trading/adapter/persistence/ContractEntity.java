package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.error.ConflictException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** Contract aggregate root. State changes go through the transition methods, which enforce the lifecycle. */
@Entity
@Table(name = "contracts")
public class ContractEntity {

    @Id
    private UUID id;
    @Column(name = "org_id", nullable = false)
    private UUID orgId;
    private String code;
    @Enumerated(EnumType.STRING)
    private ContractType type;
    private UUID customerId;
    private UUID supplierId;
    private String counterpartyName;
    private String counterpartyDocument;
    @Enumerated(EnumType.STRING)
    private Submarket submarket;
    private String energySource;
    private LocalDate startDate;
    private LocalDate endDate;
    private int termMonths;
    private BigDecimal monthlyVolumeMwh;
    private BigDecimal priceBrlMwh;
    private BigDecimal flexibilityPct;
    private String priceIndex;
    private int adjustmentMonth;
    private int billingDay;
    private int paymentTermDays;
    @Enumerated(EnumType.STRING)
    private ContractStatus status;
    private UUID renewalOfId;
    private UUID originOpportunityId;
    private int currentRevision;
    private Integer lastAdjustedYear;
    private String createdBy;
    private String submittedBy;
    private String approvedBy;
    private Instant approvedAt;
    private Instant activatedAt;
    private Instant terminatedAt;
    private String terminationReason;
    @Version
    private long version;
    private Instant createdAt;
    private Instant updatedAt;

    protected ContractEntity() {
    }

    public ContractEntity(UUID id, UUID orgId, String code, ContractType type, UUID customerId, UUID supplierId,
                          String counterpartyName, String counterpartyDocument, Submarket submarket, String energySource,
                          ContractTerms terms, String priceIndex, int billingDay, int paymentTermDays,
                          ContractStatus initialStatus, UUID renewalOfId, UUID originOpportunityId, String createdBy,
                          Instant now) {
        this.id = id;
        this.orgId = orgId;
        this.code = code;
        this.type = type;
        this.customerId = customerId;
        this.supplierId = supplierId;
        this.counterpartyName = counterpartyName;
        this.counterpartyDocument = counterpartyDocument;
        this.submarket = submarket;
        this.energySource = energySource;
        this.priceIndex = priceIndex;
        this.billingDay = billingDay;
        this.paymentTermDays = paymentTermDays;
        this.status = initialStatus;
        this.renewalOfId = renewalOfId;
        this.originOpportunityId = originOpportunityId;
        this.createdBy = createdBy;
        this.currentRevision = 1;
        this.createdAt = now;
        this.updatedAt = now;
        if (initialStatus == ContractStatus.PENDING_APPROVAL) {
            this.submittedBy = createdBy;
        }
        setTerms(terms);
    }

    public ContractTerms terms() {
        return new ContractTerms(monthlyVolumeMwh, priceBrlMwh, flexibilityPct, startDate, termMonths);
    }

    /** Applies new negotiated terms. A change while pending approval sends the contract back to DRAFT. */
    public void negotiate(ContractTerms terms, Instant now) {
        if (!status.isNegotiation()) {
            throw new ConflictException("invalid-state-transition",
                    "Proposal changes are only allowed in DRAFT or PENDING_APPROVAL (current: " + status + ")");
        }
        if (status == ContractStatus.PENDING_APPROVAL) {
            status = ContractStatus.DRAFT;
            submittedBy = null;
        }
        setTerms(terms);
        currentRevision++;
        updatedAt = now;
    }

    /** Amendment of an approved/active contract: price, volume and flexibility change; the period is kept. */
    public void amend(BigDecimal volume, BigDecimal price, BigDecimal flex, Instant now) {
        if (status != ContractStatus.ACTIVE && status != ContractStatus.APPROVED) {
            throw new ConflictException("invalid-state-transition",
                    "Amendments are only allowed on APPROVED or ACTIVE contracts (current: " + status + ")");
        }
        setTerms(new ContractTerms(volume, price, flex, startDate, termMonths));
        currentRevision++;
        updatedAt = now;
    }

    public void adjustPrice(BigDecimal newPrice, int year, Instant now) {
        if (status != ContractStatus.ACTIVE) {
            throw new ConflictException("invalid-state-transition", "Only ACTIVE contracts are price-adjusted");
        }
        this.priceBrlMwh = newPrice;
        this.lastAdjustedYear = year;
        currentRevision++;
        updatedAt = now;
    }

    public void submit(String actor, Instant now) {
        transition(ContractStatus.PENDING_APPROVAL);
        submittedBy = actor;
        updatedAt = now;
    }

    /** @return the resulting status: ACTIVE when supply already started, otherwise APPROVED. */
    public ContractStatus approve(String approver, LocalDate today, Instant now) {
        ContractStatus target = startDate.isAfter(today) ? ContractStatus.APPROVED : ContractStatus.ACTIVE;
        transition(target);
        approvedBy = approver;
        approvedAt = now;
        if (target == ContractStatus.ACTIVE) {
            activatedAt = now;
        }
        updatedAt = now;
        return target;
    }

    public void reject(Instant now) {
        if (status != ContractStatus.PENDING_APPROVAL) {
            throw new ConflictException("invalid-state-transition", "Only PENDING_APPROVAL contracts can be rejected");
        }
        transition(ContractStatus.DRAFT);
        submittedBy = null;
        updatedAt = now;
    }

    public void activate(LocalDate today, Instant now) {
        if (startDate.isAfter(today)) {
            throw new ConflictException("invalid-state-transition", "Supply has not started yet");
        }
        if (status != ContractStatus.APPROVED) {
            throw new ConflictException("invalid-state-transition", "Only APPROVED contracts can be activated");
        }
        transition(ContractStatus.ACTIVE);
        activatedAt = now;
        updatedAt = now;
    }

    public void expire(LocalDate today, Instant now) {
        if (!endDate.isBefore(today)) {
            throw new ConflictException("invalid-state-transition", "Contract term has not ended");
        }
        transition(ContractStatus.EXPIRED);
        updatedAt = now;
    }

    public void terminate(String reason, Instant now) {
        transition(ContractStatus.TERMINATED);
        terminatedAt = now;
        terminationReason = reason;
        updatedAt = now;
    }

    private void transition(ContractStatus target) {
        if (!status.canTransitionTo(target)) {
            throw new ConflictException("invalid-state-transition",
                    "Transition " + status + " -> " + target + " is not allowed");
        }
        status = target;
    }

    private void setTerms(ContractTerms terms) {
        this.monthlyVolumeMwh = terms.monthlyVolumeMwh();
        this.priceBrlMwh = terms.priceBrlMwh();
        this.flexibilityPct = terms.flexibilityPct();
        this.startDate = terms.startDate();
        this.termMonths = terms.termMonths();
        this.endDate = terms.endDate();
        this.adjustmentMonth = terms.startDate().getMonthValue();
    }

    public BigDecimal totalValueBrl() {
        return terms().totalValueBrl();
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public String getCode() { return code; }
    public ContractType getType() { return type; }
    public UUID getCustomerId() { return customerId; }
    public UUID getSupplierId() { return supplierId; }
    public String getCounterpartyName() { return counterpartyName; }
    public String getCounterpartyDocument() { return counterpartyDocument; }
    public Submarket getSubmarket() { return submarket; }
    public String getEnergySource() { return energySource; }
    public LocalDate getStartDate() { return startDate; }
    public LocalDate getEndDate() { return endDate; }
    public int getTermMonths() { return termMonths; }
    public BigDecimal getMonthlyVolumeMwh() { return monthlyVolumeMwh; }
    public BigDecimal getPriceBrlMwh() { return priceBrlMwh; }
    public BigDecimal getFlexibilityPct() { return flexibilityPct; }
    public String getPriceIndex() { return priceIndex; }
    public int getAdjustmentMonth() { return adjustmentMonth; }
    public int getBillingDay() { return billingDay; }
    public int getPaymentTermDays() { return paymentTermDays; }
    public ContractStatus getStatus() { return status; }
    public UUID getRenewalOfId() { return renewalOfId; }
    public UUID getOriginOpportunityId() { return originOpportunityId; }
    public int getCurrentRevision() { return currentRevision; }
    public Integer getLastAdjustedYear() { return lastAdjustedYear; }
    public String getCreatedBy() { return createdBy; }
    public String getSubmittedBy() { return submittedBy; }
    public String getApprovedBy() { return approvedBy; }
    public Instant getApprovedAt() { return approvedAt; }
    public Instant getActivatedAt() { return activatedAt; }
    public Instant getTerminatedAt() { return terminatedAt; }
    public String getTerminationReason() { return terminationReason; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
