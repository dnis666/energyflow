package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.ConsumerUnitEntity;
import dev.energyflow.trading.adapter.persistence.ConsumerUnitRepository;
import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.ContractRepository;
import dev.energyflow.trading.adapter.persistence.ContractRevisionRepository;
import dev.energyflow.trading.adapter.persistence.MeasurementEntity;
import dev.energyflow.trading.adapter.persistence.MeasurementRepository;
import dev.energyflow.trading.domain.calc.FlexibilityBand;
import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.error.BusinessRuleException;
import dev.energyflow.trading.shared.error.ConflictException;
import dev.energyflow.trading.shared.error.NotFoundException;
import dev.energyflow.trading.shared.security.CurrentUser;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MeasurementService {

    private final ContractRepository contracts;
    private final ContractRevisionRepository revisions;
    private final MeasurementRepository measurements;
    private final ConsumerUnitRepository units;
    private final OutboxWriter outbox;
    private final TimeProvider time;

    public MeasurementService(ContractRepository contracts, ContractRevisionRepository revisions,
                              MeasurementRepository measurements, ConsumerUnitRepository units, OutboxWriter outbox,
                              TimeProvider time) {
        this.contracts = contracts;
        this.revisions = revisions;
        this.measurements = measurements;
        this.units = units;
        this.outbox = outbox;
        this.time = time;
    }

    /**
     * Records a closed monthly measurement. Replaying the same consumption for the same contract/competence returns the
     * existing measurement ({@code created=false}); a different value for an already measured month is rejected (409).
     */
    @Transactional
    public Recorded record(UUID contractId, NewMeasurement cmd, CurrentUser user) {
        ContractEntity c = contracts.findByIdAndOrgId(contractId, user.orgId())
                .orElseThrow(() -> new NotFoundException("Contract", contractId));
        YearMonth ym = Competence.parse(cmd.competence(), "competence");
        LocalDate competence = ym.atDay(1);
        Optional<MeasurementEntity> existing = measurements.findByContractIdAndCompetence(c.getId(), competence);
        if (existing.isPresent()) {
            if (existing.get().getConsumedMwh().compareTo(cmd.consumedMwh()) == 0) {
                return new Recorded(existing.get(), false);
            }
            throw new ConflictException("duplicate-measurement",
                    "Competence " + ym + " is already measured for contract " + c.getCode() + " with a different value");
        }
        validate(c, ym);
        UUID unitId = resolveUnit(c, cmd.consumerUnitId());
        ContractTerms terms = revisions.findEffective(c.getId(), competence).map(r -> r.terms()).orElse(c.terms());
        FlexibilityBand.Result result = new FlexibilityBand(terms.monthlyVolumeMwh(), terms.flexibilityPct())
                .apply(cmd.consumedMwh());
        MeasurementEntity m = measurements.save(new MeasurementEntity(UUID.randomUUID(), c, unitId, competence, result,
                terms.priceBrlMwh(), cmd.source() != null ? cmd.source() : "MANUAL", user.subject(), time.now()));
        outbox.append(c.getOrgId(), "measurement", c.getId(), EventTypes.CONSUMPTION_MEASURED,
                EventPayloads.ConsumptionMeasured.of(m));
        return new Recorded(m, true);
    }

    @Transactional(readOnly = true)
    public List<MeasurementEntity> history(UUID contractId, CurrentUser user) {
        ContractEntity c = contracts.findByIdAndOrgId(contractId, user.orgId())
                .orElseThrow(() -> new NotFoundException("Contract", contractId));
        return measurements.findByOrgIdAndContractIdOrderByCompetence(user.orgId(), c.getId());
    }

    @Transactional(readOnly = true)
    public Page<MeasurementEntity> search(CurrentUser user, YearMonth from, YearMonth to, UUID contractId, Pageable p) {
        return measurements.search(user.orgId(), from.atDay(1), to.atDay(1), contractId, p);
    }

    private void validate(ContractEntity c, YearMonth ym) {
        if (c.getType() != ContractType.SALE) {
            throw new BusinessRuleException("Measurements are recorded for SALE contracts only");
        }
        if (!c.getStatus().hasDelivered()) {
            throw new BusinessRuleException("Contract " + c.getCode() + " is " + c.getStatus() + "; it has no supply to measure");
        }
        if (!ym.isBefore(time.currentMonth())) {
            throw new BusinessRuleException("Only closed months can be measured (competence must be before "
                    + time.currentMonth() + ")");
        }
        if (ym.isBefore(YearMonth.from(c.getStartDate())) || ym.isAfter(YearMonth.from(c.getEndDate()))) {
            throw new BusinessRuleException("Competence " + ym + " is outside the supply period "
                    + YearMonth.from(c.getStartDate()) + ".." + YearMonth.from(c.getEndDate()));
        }
        if (c.getStatus() == ContractStatus.TERMINATED && c.getTerminatedAt() != null
                && ym.isAfter(YearMonth.from(c.getTerminatedAt().atZone(ZoneOffset.UTC)))) {
            throw new BusinessRuleException("Competence " + ym + " is after the contract termination");
        }
    }

    private UUID resolveUnit(ContractEntity c, UUID requested) {
        if (requested != null) {
            ConsumerUnitEntity u = units.findByIdAndOrgId(requested, c.getOrgId())
                    .filter(x -> x.getCustomerId().equals(c.getCustomerId()))
                    .orElseThrow(() -> new BusinessRuleException("Consumer unit does not belong to the contract customer"));
            return u.getId();
        }
        return units.findByOrgIdAndCustomerIdOrderByCode(c.getOrgId(), c.getCustomerId()).stream().findFirst()
                .map(ConsumerUnitEntity::getId).orElse(null);
    }

    public record NewMeasurement(
            @NotBlank @Pattern(regexp = "^\\d{4}-(0[1-9]|1[0-2])$", message = "must be YYYY-MM") String competence,
            @NotNull @DecimalMin("0.000") @Digits(integer = 11, fraction = 3) BigDecimal consumedMwh,
            UUID consumerUnitId,
            String source) {
    }

    public record Recorded(MeasurementEntity measurement, boolean created) {
    }
}
