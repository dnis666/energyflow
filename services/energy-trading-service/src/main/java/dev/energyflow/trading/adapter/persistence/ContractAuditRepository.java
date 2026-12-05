package dev.energyflow.trading.adapter.persistence;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ContractAuditRepository extends JpaRepository<ContractAuditEntity, Long> {

    List<ContractAuditEntity> findByOrgIdAndContractIdOrderByIdAsc(UUID orgId, UUID contractId);
}
