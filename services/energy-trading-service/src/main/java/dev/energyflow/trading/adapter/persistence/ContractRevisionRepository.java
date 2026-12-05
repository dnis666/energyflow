package dev.energyflow.trading.adapter.persistence;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ContractRevisionRepository extends JpaRepository<ContractRevisionEntity, UUID> {

    List<ContractRevisionEntity> findByContractIdOrderByRevisionNo(UUID contractId);

    /** Terms in force for a competence: latest revision effective on or before it (ignores pre-approval proposals). */
    @Query(value = """
            select * from contract_revisions r where r.contract_id = :contractId and r.effective_from <= :competence
            order by r.effective_from desc, r.revision_no desc limit 1
            """, nativeQuery = true)
    Optional<ContractRevisionEntity> findEffective(@Param("contractId") UUID contractId,
                                                   @Param("competence") LocalDate competence);
}
