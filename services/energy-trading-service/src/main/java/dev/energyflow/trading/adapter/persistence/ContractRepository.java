package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.Submarket;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ContractRepository extends JpaRepository<ContractEntity, UUID> {

    Optional<ContractEntity> findByIdAndOrgId(UUID id, UUID orgId);

    Optional<ContractEntity> findByOrgIdAndOriginOpportunityId(UUID orgId, UUID opportunityId);

    boolean existsByOrgIdAndRenewalOfId(UUID orgId, UUID renewalOfId);

    @Query("""
            select c from ContractEntity c where c.orgId = :org
              and (:status is null or c.status = :status)
              and (:type is null or c.type = :type)
              and (:submarket is null or c.submarket = :submarket)
              and (:customerId is null or c.customerId = :customerId)
              and (:supplierId is null or c.supplierId = :supplierId)
              and (:q is null or lower(c.code) like :q or lower(c.counterpartyName) like :q)
            """)
    Page<ContractEntity> search(@Param("org") UUID org, @Param("status") ContractStatus status,
                                @Param("type") ContractType type, @Param("submarket") Submarket submarket,
                                @Param("customerId") UUID customerId, @Param("supplierId") UUID supplierId,
                                @Param("q") String q, Pageable pageable);

    @Query("select c.id from ContractEntity c where c.status = 'APPROVED' and c.startDate <= :today")
    List<UUID> findDueForActivation(@Param("today") LocalDate today);

    @Query("select c.id from ContractEntity c where c.status = 'ACTIVE' and c.endDate < :today")
    List<UUID> findDueForExpiration(@Param("today") LocalDate today);

    @Query("""
            select c.id from ContractEntity c where c.status = 'ACTIVE' and c.adjustmentMonth = :month
              and c.startDate <= :startedBefore and (c.lastAdjustedYear is null or c.lastAdjustedYear < :year)
            """)
    List<UUID> findDueForPriceAdjustment(@Param("month") int month, @Param("startedBefore") LocalDate startedBefore,
                                         @Param("year") int year);

    @Query(value = "select nextval('contract_code_seq')", nativeQuery = true)
    long nextCodeSequence();
}
