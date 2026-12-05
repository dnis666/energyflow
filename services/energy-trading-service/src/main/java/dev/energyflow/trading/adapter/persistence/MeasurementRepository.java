package dev.energyflow.trading.adapter.persistence;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MeasurementRepository extends JpaRepository<MeasurementEntity, UUID> {

    Optional<MeasurementEntity> findByContractIdAndCompetence(UUID contractId, LocalDate competence);

    List<MeasurementEntity> findByOrgIdAndContractIdOrderByCompetence(UUID orgId, UUID contractId);

    @Query("""
            select m from MeasurementEntity m where m.orgId = :org
              and m.competence between :from and :to
              and (:contractId is null or m.contractId = :contractId)
            """)
    Page<MeasurementEntity> search(@Param("org") UUID org, @Param("from") LocalDate from, @Param("to") LocalDate to,
                                   @Param("contractId") UUID contractId, Pageable pageable);
}
