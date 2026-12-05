package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.Submarket;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CustomerRepository extends JpaRepository<CustomerEntity, UUID> {

    Optional<CustomerEntity> findByIdAndOrgId(UUID id, UUID orgId);

    @Query("""
            select c from CustomerEntity c where c.orgId = :org
              and (:submarket is null or c.submarket = :submarket)
              and (:q is null or lower(c.legalName) like :q or c.cnpj like :q)
            """)
    Page<CustomerEntity> search(@Param("org") UUID org, @Param("submarket") Submarket submarket, @Param("q") String q,
                                Pageable pageable);
}
