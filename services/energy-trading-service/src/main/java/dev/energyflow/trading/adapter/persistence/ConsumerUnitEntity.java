package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.Submarket;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "consumer_units")
public class ConsumerUnitEntity {

    @Id
    private UUID id;
    @Column(name = "org_id", nullable = false)
    private UUID orgId;
    private UUID customerId;
    private String code;
    private String distributor;
    @Enumerated(EnumType.STRING)
    private Submarket submarket;
    private String voltageClass;
    private int contractedDemandKw;
    private Instant createdAt;

    protected ConsumerUnitEntity() {
    }

    public ConsumerUnitEntity(UUID id, UUID orgId, UUID customerId, String code, String distributor, Submarket submarket,
                              String voltageClass, int contractedDemandKw, Instant now) {
        this.id = id;
        this.orgId = orgId;
        this.customerId = customerId;
        this.code = code;
        this.distributor = distributor;
        this.submarket = submarket;
        this.voltageClass = voltageClass;
        this.contractedDemandKw = contractedDemandKw;
        this.createdAt = now;
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public UUID getCustomerId() { return customerId; }
    public String getCode() { return code; }
    public String getDistributor() { return distributor; }
    public Submarket getSubmarket() { return submarket; }
    public String getVoltageClass() { return voltageClass; }
    public int getContractedDemandKw() { return contractedDemandKw; }
}
