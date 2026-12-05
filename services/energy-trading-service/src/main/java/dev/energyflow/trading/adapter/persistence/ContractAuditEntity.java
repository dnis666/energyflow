package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.ContractStatus;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "contract_audit_log")
public class ContractAuditEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private UUID orgId;
    private UUID contractId;
    private String action;
    @Enumerated(EnumType.STRING)
    private ContractStatus fromStatus;
    @Enumerated(EnumType.STRING)
    private ContractStatus toStatus;
    private String actor;
    private String detail;
    private String correlationId;
    private Instant occurredAt;

    protected ContractAuditEntity() {
    }

    public ContractAuditEntity(UUID orgId, UUID contractId, String action, ContractStatus fromStatus,
                               ContractStatus toStatus, String actor, String detail, String correlationId, Instant now) {
        this.orgId = orgId;
        this.contractId = contractId;
        this.action = action;
        this.fromStatus = fromStatus;
        this.toStatus = toStatus;
        this.actor = actor;
        this.detail = detail;
        this.correlationId = correlationId;
        this.occurredAt = now;
    }

    public Long getId() { return id; }
    public String getAction() { return action; }
    public ContractStatus getFromStatus() { return fromStatus; }
    public ContractStatus getToStatus() { return toStatus; }
    public String getActor() { return actor; }
    public String getDetail() { return detail; }
    public String getCorrelationId() { return correlationId; }
    public Instant getOccurredAt() { return occurredAt; }
}
