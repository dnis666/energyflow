package dev.energyflow.trading.adapter.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface SupplierRepository extends JpaRepository<SupplierEntity, UUID> {

    Optional<SupplierEntity> findByIdAndOrgId(UUID id, UUID orgId);

    @Query("select s from SupplierEntity s where s.orgId = :org and (:q is null or lower(s.name) like :q or s.cnpj like :q)")
    Page<SupplierEntity> search(@Param("org") UUID org, @Param("q") String q, Pageable pageable);
}
