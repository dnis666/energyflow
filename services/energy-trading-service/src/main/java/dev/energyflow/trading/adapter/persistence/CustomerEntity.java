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

/** Local projection of a commercial customer (seeded, then upserted from commercial.opportunity.won events). */
@Entity
@Table(name = "customers")
public class CustomerEntity {

    @Id
    private UUID id;
    @Column(name = "org_id", nullable = false)
    private UUID orgId;
    private String legalName;
    private String tradeName;
    private String cnpj;
    private String segment;
    @Enumerated(EnumType.STRING)
    private Submarket submarket;
    private String status;
    private Instant createdAt;
    private Instant updatedAt;

    protected CustomerEntity() {
    }

    public CustomerEntity(UUID id, UUID orgId, String legalName, String tradeName, String cnpj, String segment,
                          Submarket submarket, Instant now) {
        this.id = id;
        this.orgId = orgId;
        this.status = "ACTIVE";
        this.createdAt = now;
        update(legalName, tradeName, cnpj, segment, submarket, now);
    }

    public void update(String legalName, String tradeName, String cnpj, String segment, Submarket submarket, Instant now) {
        this.legalName = legalName;
        this.tradeName = tradeName;
        this.cnpj = cnpj;
        this.segment = segment;
        this.submarket = submarket;
        this.updatedAt = now;
    }

    public UUID getId() { return id; }
    public UUID getOrgId() { return orgId; }
    public String getLegalName() { return legalName; }
    public String getTradeName() { return tradeName; }
    public String getCnpj() { return cnpj; }
    public String getSegment() { return segment; }
    public Submarket getSubmarket() { return submarket; }
    public String getStatus() { return status; }
    public Instant getCreatedAt() { return createdAt; }
}
