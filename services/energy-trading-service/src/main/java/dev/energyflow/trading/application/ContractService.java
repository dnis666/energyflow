package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.ContractAuditEntity;
import dev.energyflow.trading.adapter.persistence.ContractAuditRepository;
import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.ContractRepository;
import dev.energyflow.trading.adapter.persistence.ContractRevisionEntity;
import dev.energyflow.trading.adapter.persistence.ContractRevisionRepository;
import dev.energyflow.trading.adapter.persistence.CustomerEntity;
import dev.energyflow.trading.adapter.persistence.CustomerRepository;
import dev.energyflow.trading.adapter.persistence.SupplierEntity;
import dev.energyflow.trading.adapter.persistence.SupplierRepository;
import dev.energyflow.trading.config.RulesProperties;
import dev.energyflow.trading.domain.calc.ApprovalPolicy;
import dev.energyflow.trading.domain.calc.IpcaAdjustment;
import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractTerms;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.RevisionKind;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.error.BusinessRuleException;
import dev.energyflow.trading.shared.error.ForbiddenOperationException;
import dev.energyflow.trading.shared.error.NotFoundException;
import dev.energyflow.trading.shared.security.CurrentUser;
import dev.energyflow.trading.shared.web.CorrelationId;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ContractService {

    public static final String SYSTEM_ACTOR = "system";
    private static final Logger log = LoggerFactory.getLogger(ContractService.class);

    private final ContractRepository contracts;
    private final ContractRevisionRepository revisions;
    private final ContractAuditRepository audit;
    private final CustomerRepository customers;
    private final SupplierRepository suppliers;
    private final OutboxWriter outbox;
    private final TimeProvider time;
    private final RulesProperties rules;
    private final ApprovalPolicy approvalPolicy;
    private final JdbcTemplate jdbc;

    public ContractService(ContractRepository contracts, ContractRevisionRepository revisions,
                           ContractAuditRepository audit, CustomerRepository customers, SupplierRepository suppliers,
                           OutboxWriter outbox, TimeProvider time, RulesProperties rules, JdbcTemplate jdbc) {
        this.contracts = contracts;
        this.revisions = revisions;
        this.audit = audit;
        this.customers = customers;
        this.suppliers = suppliers;
        this.outbox = outbox;
        this.time = time;
        this.rules = rules;
        this.jdbc = jdbc;
        this.approvalPolicy = new ApprovalPolicy(rules.approval().executiveThresholdBrl());
    }

    @Transactional(readOnly = true)
    public ContractEntity get(UUID id, CurrentUser user) {
        return load(id, user.orgId());
    }

    @Transactional(readOnly = true)
    public Page<ContractEntity> search(CurrentUser user, ContractStatus status, ContractType type, Submarket submarket,
                                       UUID customerId, UUID supplierId, String q, Pageable pageable) {
        String like = q == null || q.isBlank() ? null : "%" + q.trim().toLowerCase() + "%";
        return contracts.search(user.orgId(), status, type, submarket, customerId, supplierId, like, pageable);
    }

    @Transactional
    public ContractEntity create(ContractCommands.Create cmd, CurrentUser user) {
        Instant now = time.now();
        ContractTerms terms = new ContractTerms(cmd.monthlyVolumeMwh(), cmd.priceBrlMwh(),
                cmd.flexibilityPct() != null ? cmd.flexibilityPct() : rules.contractDefaults().flexibilityPct(),
                cmd.startDate(), cmd.termMonths());
        validateTerms(terms);
        Counterparty cp = resolveCounterparty(cmd.type(), cmd.customerId(), cmd.supplierId(), user.orgId());
        ContractEntity contract = new ContractEntity(UUID.randomUUID(), user.orgId(), nextCode(cmd.type(), terms.startDate()),
                cmd.type(), cp.customerId, cp.supplierId, cp.name, cp.document, cp.submarket,
                cmd.energySource() != null ? cmd.energySource() : cp.energySource, terms,
                rules.contractDefaults().priceIndex(),
                cmd.billingDay() != null ? cmd.billingDay() : rules.contractDefaults().billingDay(),
                cmd.paymentTermDays() != null ? cmd.paymentTermDays() : rules.contractDefaults().paymentTermDays(),
                ContractStatus.DRAFT, null, null, user.subject(), now);
        contracts.save(contract);
        revisions.save(new ContractRevisionEntity(contract, RevisionKind.ORIGINAL, terms.startDate(), "Initial proposal",
                user.subject(), now));
        audit(contract, "CREATED", null, ContractStatus.DRAFT, user.subject(), null, now);
        return contract;
    }

    /** Creates a sale contract born from a won opportunity (already negotiated): goes straight to PENDING_APPROVAL. */
    @Transactional
    public ContractEntity createFromOpportunity(UUID orgId, UUID opportunityId, CustomerEntity customer,
                                                ContractTerms terms, String ownerId) {
        Instant now = time.now();
        validateTerms(terms);
        ContractEntity contract = new ContractEntity(UUID.randomUUID(), orgId, nextCode(ContractType.SALE, terms.startDate()),
                ContractType.SALE, customer.getId(), null, customer.getLegalName(), customer.getCnpj(),
                customer.getSubmarket(), rules.contractDefaults().energySource(), terms,
                rules.contractDefaults().priceIndex(), rules.contractDefaults().billingDay(),
                rules.contractDefaults().paymentTermDays(), ContractStatus.PENDING_APPROVAL, null, opportunityId,
                ownerId, now);
        contracts.save(contract);
        revisions.save(new ContractRevisionEntity(contract, RevisionKind.ORIGINAL, terms.startDate(),
                "Won opportunity " + opportunityId, ownerId, now));
        audit(contract, "CREATED_FROM_OPPORTUNITY", null, ContractStatus.PENDING_APPROVAL, ownerId,
                "opportunityId=" + opportunityId, now);
        return contract;
    }

    @Transactional
    public ContractEntity changeTerms(UUID id, ContractCommands.Terms cmd, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        Instant now = time.now();
        ContractStatus before = c.getStatus();
        if (before.isNegotiation()) {
            ContractTerms terms = new ContractTerms(cmd.monthlyVolumeMwh(), cmd.priceBrlMwh(), cmd.flexibilityPct(),
                    cmd.startDate() != null ? cmd.startDate() : c.getStartDate(),
                    cmd.termMonths() != null ? cmd.termMonths() : c.getTermMonths());
            validateTerms(terms);
            c.negotiate(terms, now);
            revisions.save(new ContractRevisionEntity(c, RevisionKind.PROPOSAL, terms.startDate(), cmd.reason(),
                    user.subject(), now));
            audit(c, "PROPOSAL_REVISED", before, c.getStatus(), user.subject(), "revision " + c.getCurrentRevision(), now);
            return c;
        }
        if (cmd.startDate() != null && !cmd.startDate().equals(c.getStartDate())
                || cmd.termMonths() != null && cmd.termMonths() != c.getTermMonths()) {
            throw new BusinessRuleException("Supply period of an approved contract cannot be amended; use renewal or termination");
        }
        ContractTerms amended = new ContractTerms(cmd.monthlyVolumeMwh(), cmd.priceBrlMwh(), cmd.flexibilityPct(),
                c.getStartDate(), c.getTermMonths());
        validateTerms(amended);
        if (approvalPolicy.requiresExecutive(amended.totalValueBrl()) && !user.hasAnyRole("EXECUTIVE", "ADMIN")) {
            throw new ForbiddenOperationException("approval-required",
                    "Amended total value exceeds the executive threshold; an EXECUTIVE or ADMIN must amend it");
        }
        c.amend(amended.monthlyVolumeMwh(), amended.priceBrlMwh(), amended.flexibilityPct(), now);
        LocalDate effective = time.currentMonth().plusMonths(1).atDay(1);
        if (effective.isBefore(c.getStartDate())) {
            effective = c.getStartDate();
        }
        revisions.save(new ContractRevisionEntity(c, RevisionKind.AMENDMENT, effective, cmd.reason(), user.subject(), now));
        audit(c, "AMENDED", before, c.getStatus(), user.subject(), "revision " + c.getCurrentRevision()
                + " effective " + effective, now);
        return c;
    }

    @Transactional
    public ContractEntity submit(UUID id, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        ContractStatus before = c.getStatus();
        c.submit(user.subject(), time.now());
        audit(c, "SUBMITTED", before, c.getStatus(), user.subject(), null, time.now());
        return c;
    }

    @Transactional
    public ContractEntity approve(UUID id, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        if (c.getStatus() != ContractStatus.PENDING_APPROVAL) {
            throw new dev.energyflow.trading.shared.error.ConflictException("invalid-state-transition",
                    "Only PENDING_APPROVAL contracts can be approved (current: " + c.getStatus() + ")");
        }
        switch (approvalPolicy.evaluate(c.getCreatedBy(), user.subject(), user.roles(), c.totalValueBrl())) {
            case SAME_USER -> throw new ForbiddenOperationException("four-eyes-violation",
                    "The contract creator cannot approve their own contract");
            case INSUFFICIENT_ROLE -> throw new ForbiddenOperationException("approval-required",
                    "Contracts above " + rules.approval().executiveThresholdBrl() + " BRL need EXECUTIVE or ADMIN approval");
            case ALLOWED -> { }
        }
        Instant now = time.now();
        ContractStatus target = c.approve(user.subject(), time.today(), now);
        audit(c, "APPROVED", ContractStatus.PENDING_APPROVAL, target, user.subject(),
                "totalValueBrl=" + c.totalValueBrl(), now);
        if (target == ContractStatus.ACTIVE) {
            publishActivated(c);
        }
        return c;
    }

    @Transactional
    public ContractEntity reject(UUID id, String reason, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        c.reject(time.now());
        audit(c, "REJECTED", ContractStatus.PENDING_APPROVAL, ContractStatus.DRAFT, user.subject(), reason, time.now());
        return c;
    }

    @Transactional
    public ContractEntity terminate(UUID id, String reason, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        ContractStatus before = c.getStatus();
        Instant now = time.now();
        c.terminate(reason, now);
        audit(c, "TERMINATED", before, ContractStatus.TERMINATED, user.subject(), reason, now);
        outbox.append(c.getOrgId(), "contract", c.getId(), EventTypes.CONTRACT_TERMINATED,
                EventPayloads.ContractTerminated.of(c, now));
        return c;
    }

    @Transactional
    public ContractEntity renew(UUID id, ContractCommands.Renew cmd, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        if (c.getStatus() != ContractStatus.ACTIVE && c.getStatus() != ContractStatus.EXPIRED) {
            throw new BusinessRuleException("Only ACTIVE or EXPIRED contracts can be renewed");
        }
        if (contracts.existsByOrgIdAndRenewalOfId(c.getOrgId(), c.getId())) {
            throw new dev.energyflow.trading.shared.error.ConflictException("already-renewed",
                    "Contract " + c.getCode() + " already has a renewal");
        }
        Instant now = time.now();
        LocalDate start = c.getEndDate().plusDays(1);
        ContractTerms terms = new ContractTerms(
                cmd != null && cmd.monthlyVolumeMwh() != null ? cmd.monthlyVolumeMwh() : c.getMonthlyVolumeMwh(),
                cmd != null && cmd.priceBrlMwh() != null ? cmd.priceBrlMwh() : c.getPriceBrlMwh(),
                c.getFlexibilityPct(), start,
                cmd != null && cmd.termMonths() != null ? cmd.termMonths() : rules.renewal().defaultTermMonths());
        validateTerms(terms);
        ContractEntity renewal = new ContractEntity(UUID.randomUUID(), c.getOrgId(), nextCode(c.getType(), start),
                c.getType(), c.getCustomerId(), c.getSupplierId(), c.getCounterpartyName(), c.getCounterpartyDocument(),
                c.getSubmarket(), c.getEnergySource(), terms, c.getPriceIndex(), c.getBillingDay(),
                c.getPaymentTermDays(), ContractStatus.DRAFT, c.getId(), null, user.subject(), now);
        contracts.save(renewal);
        revisions.save(new ContractRevisionEntity(renewal, RevisionKind.ORIGINAL, start, "Renewal of " + c.getCode(),
                user.subject(), now));
        audit(renewal, "CREATED_AS_RENEWAL", null, ContractStatus.DRAFT, user.subject(), "renewalOf=" + c.getCode(), now);
        audit(c, "RENEWAL_CREATED", c.getStatus(), c.getStatus(), user.subject(), "renewal=" + renewal.getCode(), now);
        return renewal;
    }

    @Transactional(readOnly = true)
    public PriceAdjustmentPreview previewAdjustment(UUID id, CurrentUser user) {
        return preview(load(id, user.orgId()), time.currentMonth());
    }

    @Transactional
    public ContractEntity applyAdjustment(UUID id, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        PriceAdjustmentPreview p = preview(c, time.currentMonth());
        if (!p.due()) {
            throw new BusinessRuleException("IPCA adjustment is not due for " + time.currentMonth() + ": " + p.reason());
        }
        applyAdjustment(c, p, user.subject());
        return c;
    }

    private void applyAdjustment(ContractEntity c, PriceAdjustmentPreview p, String actor) {
        Instant now = time.now();
        c.adjustPrice(p.newPriceBrlMwh(), p.competence().getYear(), now);
        revisions.save(new ContractRevisionEntity(c, RevisionKind.PRICE_ADJUSTMENT, p.competence().atDay(1),
                "IPCA (simulated) factor " + p.factor() + " over " + p.windowStart() + ".." + p.windowEnd(), actor, now));
        audit(c, "PRICE_ADJUSTED", c.getStatus(), c.getStatus(), actor,
                p.oldPriceBrlMwh() + " -> " + p.newPriceBrlMwh(), now);
    }

    PriceAdjustmentPreview preview(ContractEntity c, YearMonth current) {
        YearMonth adjustmentMonth = YearMonth.of(current.getYear(), c.getAdjustmentMonth());
        YearMonth windowStart = IpcaAdjustment.windowStart(adjustmentMonth);
        YearMonth windowEnd = adjustmentMonth.minusMonths(1);
        List<BigDecimal> ipca = jdbc.queryForList(
                "select monthly_pct from ipca_index where competence between ? and ? order by competence",
                BigDecimal.class, windowStart.atDay(1), windowEnd.atDay(1));
        boolean due = c.getStatus() == ContractStatus.ACTIVE
                && IpcaAdjustment.isDue(c.getStartDate(), c.getAdjustmentMonth(), c.getLastAdjustedYear(), current);
        String reason = due ? null : c.getStatus() != ContractStatus.ACTIVE ? "contract is not ACTIVE"
                : current.getMonthValue() != c.getAdjustmentMonth() ? "anniversary month is " + c.getAdjustmentMonth()
                : c.getLastAdjustedYear() != null && c.getLastAdjustedYear() >= current.getYear() ? "already adjusted this year"
                : "first anniversary not reached";
        if (ipca.size() != 12) {
            return new PriceAdjustmentPreview(false, "IPCA series incomplete", adjustmentMonth, windowStart, windowEnd,
                    null, c.getPriceBrlMwh(), null);
        }
        BigDecimal factor = IpcaAdjustment.accumulatedFactor(ipca);
        return new PriceAdjustmentPreview(due, reason, adjustmentMonth, windowStart, windowEnd, factor,
                c.getPriceBrlMwh(), IpcaAdjustment.adjustedPrice(c.getPriceBrlMwh(), factor));
    }

    @Transactional(readOnly = true)
    public List<ContractRevisionEntity> revisions(UUID id, CurrentUser user) {
        return revisions.findByContractIdOrderByRevisionNo(load(id, user.orgId()).getId());
    }

    @Transactional(readOnly = true)
    public List<ContractAuditEntity> auditLog(UUID id, CurrentUser user) {
        ContractEntity c = load(id, user.orgId());
        return audit.findByOrgIdAndContractIdOrderByOccurredAtAscIdAsc(c.getOrgId(), c.getId());
    }

    // ---- scheduled transitions (system actor, one transaction per contract) ----

    @Transactional
    public boolean activateIfDue(UUID id) {
        ContractEntity c = contracts.findById(id).orElseThrow();
        if (c.getStatus() != ContractStatus.APPROVED || c.getStartDate().isAfter(time.today())) {
            return false;
        }
        c.activate(time.today(), time.now());
        audit(c, "ACTIVATED", ContractStatus.APPROVED, ContractStatus.ACTIVE, SYSTEM_ACTOR, "start date reached", time.now());
        publishActivated(c);
        log.info("Contract {} activated by schedule", c.getCode());
        return true;
    }

    @Transactional
    public boolean expireIfDue(UUID id) {
        ContractEntity c = contracts.findById(id).orElseThrow();
        if (c.getStatus() != ContractStatus.ACTIVE || !c.getEndDate().isBefore(time.today())) {
            return false;
        }
        c.expire(time.today(), time.now());
        audit(c, "EXPIRED", ContractStatus.ACTIVE, ContractStatus.EXPIRED, SYSTEM_ACTOR, "end date passed", time.now());
        return true;
    }

    @Transactional
    public boolean adjustIfDue(UUID id) {
        ContractEntity c = contracts.findById(id).orElseThrow();
        PriceAdjustmentPreview p = preview(c, time.currentMonth());
        if (!p.due()) {
            return false;
        }
        applyAdjustment(c, p, SYSTEM_ACTOR);
        return true;
    }

    // ---- helpers ----

    private void publishActivated(ContractEntity c) {
        outbox.append(c.getOrgId(), "contract", c.getId(), EventTypes.CONTRACT_ACTIVATED,
                EventPayloads.ContractActivated.of(c));
    }

    private ContractEntity load(UUID id, UUID orgId) {
        return contracts.findByIdAndOrgId(id, orgId).orElseThrow(() -> new NotFoundException("Contract", id));
    }

    private void audit(ContractEntity c, String action, ContractStatus from, ContractStatus to, String actor,
                       String detail, Instant now) {
        audit.save(new ContractAuditEntity(c.getOrgId(), c.getId(), action, from, to, actor, detail,
                CorrelationId.current(), now));
    }

    private String nextCode(ContractType type, LocalDate start) {
        return type.codePrefix() + "-" + start.getYear() + "-" + contracts.nextCodeSequence();
    }

    void validateTerms(ContractTerms t) {
        if (t.startDate().getDayOfMonth() != 1) {
            throw new BusinessRuleException("Supply must start on the first day of a month");
        }
        if (t.monthlyVolumeMwh().signum() <= 0 || t.priceBrlMwh().signum() <= 0) {
            throw new BusinessRuleException("Volume and price must be positive");
        }
        if (t.termMonths() < 1) {
            throw new BusinessRuleException("Term must be at least one month");
        }
        if (t.flexibilityPct().compareTo(rules.flexibility().minPct()) < 0
                || t.flexibilityPct().compareTo(rules.flexibility().maxPct()) > 0) {
            throw new BusinessRuleException("Flexibility must be within [" + rules.flexibility().minPct() + ", "
                    + rules.flexibility().maxPct() + "] %");
        }
    }

    private Counterparty resolveCounterparty(ContractType type, UUID customerId, UUID supplierId, UUID orgId) {
        if (type == ContractType.SALE) {
            if (customerId == null || supplierId != null) {
                throw new BusinessRuleException("A SALE contract requires customerId (and no supplierId)");
            }
            CustomerEntity c = customers.findByIdAndOrgId(customerId, orgId)
                    .orElseThrow(() -> new BusinessRuleException("Unknown customer " + customerId));
            return new Counterparty(c.getId(), null, c.getLegalName(), c.getCnpj(), c.getSubmarket(),
                    rules.contractDefaults().energySource());
        }
        if (supplierId == null || customerId != null) {
            throw new BusinessRuleException("A PURCHASE contract requires supplierId (and no customerId)");
        }
        SupplierEntity s = suppliers.findByIdAndOrgId(supplierId, orgId)
                .orElseThrow(() -> new BusinessRuleException("Unknown supplier " + supplierId));
        return new Counterparty(null, s.getId(), s.getName(), s.getCnpj(), s.getSubmarket(), s.getEnergySource());
    }

    private record Counterparty(UUID customerId, UUID supplierId, String name, String document, Submarket submarket,
                                String energySource) {
    }

    public record PriceAdjustmentPreview(boolean due, String reason, YearMonth competence, YearMonth windowStart,
                                         YearMonth windowEnd, BigDecimal factor, BigDecimal oldPriceBrlMwh,
                                         BigDecimal newPriceBrlMwh) {
    }
}
