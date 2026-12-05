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
@Table(name = "suppliers")
public class SupplierEntity {

    @Id
    private UUID id;
    @Column(name = "org_id", nullable = false)
    private UUID orgId;
    private String name;
    private String cnpj;
    private String energySource;
    @Enumerated(EnumType.STRING)
    private Submarket submarket;
    private Instant createdAt;

    protected SupplierEntity() {
    }

    public SupplierEntity(UUID id, UUID orgId, String name, String cnpj, String energySource, Submarket submarket, Instant now) {
        this.id = id;
        this.orgId = orgId;
        this.name = name;
        this.cnpj = cnpj;
        this.energySource = energySource;
        this.submarket = submarket;
        this.createdAt = now;
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public String getName() { return name; }
    public String getCnpj() { return cnpj; }
    public String getEnergySource() { return energySource; }
    public Submarket getSubmarket() { return submarket; }
}
