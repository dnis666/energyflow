package dev.energyflow.trading.adapter.persistence;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ConsumerUnitRepository extends JpaRepository<ConsumerUnitEntity, UUID> {

    Optional<ConsumerUnitEntity> findByIdAndOrgId(UUID id, UUID orgId);

    List<ConsumerUnitEntity> findByOrgIdAndCustomerIdOrderByCode(UUID orgId, UUID customerId);

    boolean existsByOrgIdAndCode(UUID orgId, String code);
}
