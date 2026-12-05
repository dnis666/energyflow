package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.ContractRepository;
import dev.energyflow.trading.adapter.persistence.CustomerEntity;
import dev.energyflow.trading.adapter.persistence.CustomerRepository;
import dev.energyflow.trading.adapter.persistence.ProcessedEventRepository;
import dev.energyflow.trading.config.RulesProperties;
import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.Submarket;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** commercial.opportunity.won.v1 -> customer projection upsert + SALE contract in PENDING_APPROVAL (idempotent). */
@Service
public class OpportunityWonHandler {

    private static final Logger log = LoggerFactory.getLogger(OpportunityWonHandler.class);

    private final ProcessedEventRepository processed;
    private final CustomerRepository customers;
    private final ContractRepository contracts;
    private final ContractService contractService;
    private final TimeProvider time;
    private final RulesProperties rules;

    public OpportunityWonHandler(ProcessedEventRepository processed, CustomerRepository customers,
                                 ContractRepository contracts, ContractService contractService, TimeProvider time,
                                 RulesProperties rules) {
        this.processed = processed;
        this.customers = customers;
        this.contracts = contracts;
        this.contractService = contractService;
        this.time = time;
        this.rules = rules;
    }

    @Transactional
    public Optional<ContractEntity> handle(OpportunityWon event) {
        if (!processed.markProcessed(event.eventId(), EventTypes.OPPORTUNITY_WON_TOPIC)) {
            log.info("Duplicate event {} ignored", event.eventId());
            return Optional.empty();
        }
        Optional<ContractEntity> existing = contracts.findByOrgIdAndOriginOpportunityId(event.orgId(), event.opportunityId());
        if (existing.isPresent()) {
            log.info("Opportunity {} already has contract {}", event.opportunityId(), existing.get().getCode());
            return Optional.empty();
        }
        CustomerEntity customer = customers.findById(event.customerId())
                .filter(c -> c.getOrgId().equals(event.orgId()))
                .map(c -> {
                    c.update(event.legalName(), c.getTradeName(), event.cnpj(), event.segment(), event.submarket(), time.now());
                    return c;
                })
                .orElseGet(() -> customers.save(new CustomerEntity(event.customerId(), event.orgId(), event.legalName(),
                        null, event.cnpj(), event.segment(), event.submarket(), time.now())));
        ContractTerms terms = new ContractTerms(event.monthlyVolumeMwh(), event.proposedPriceBrlMwh(),
                rules.contractDefaults().flexibilityPct(), event.startDate(), event.termMonths());
        ContractEntity contract = contractService.createFromOpportunity(event.orgId(), event.opportunityId(), customer,
                terms, event.ownerId().toString());
        log.info("Contract {} created from opportunity {}", contract.getCode(), event.opportunityId());
        return Optional.of(contract);
    }

    public record OpportunityWon(UUID eventId, UUID orgId, UUID opportunityId, UUID customerId, String legalName,
                                 String cnpj, String segment, Submarket submarket, BigDecimal monthlyVolumeMwh,
                                 BigDecimal proposedPriceBrlMwh, int termMonths, LocalDate startDate, UUID ownerId) {
    }
}
