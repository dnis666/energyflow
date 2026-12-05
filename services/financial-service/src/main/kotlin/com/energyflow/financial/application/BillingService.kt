package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.ContractTermsJpaRepository
import com.energyflow.financial.adapters.out.persistence.InvoiceEntity
import com.energyflow.financial.adapters.out.persistence.InvoiceJpaRepository
import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.config.Topics
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Competence
import com.energyflow.financial.domain.ConflictException
import com.energyflow.financial.domain.Energy
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.billing.BillingCalendar
import com.energyflow.financial.domain.billing.EnergyInvoiceCalculator
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.receivables.InvoiceKind
import com.energyflow.financial.domain.receivables.InvoiceStatus
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.util.UUID

data class Counterparty(val id: UUID, val name: String, val document: String)

data class ContractActivated(
    val contractId: UUID,
    val code: String,
    val type: String,
    val counterparty: Counterparty,
    val submarket: String,
    val startDate: LocalDate,
    val endDate: LocalDate,
    val monthlyVolumeMwh: BigDecimal,
    val priceBrlMwh: BigDecimal,
    val flexibilityPct: BigDecimal,
    val billingDay: Int,
    val paymentTermDays: Int,
)

data class ConsumptionMeasured(
    val measurementId: UUID,
    val contractId: UUID,
    val customerId: UUID,
    val competence: String,
    val billableMwh: BigDecimal,
    val priceBrlMwh: BigDecimal,
)

data class ManualInvoiceCommand(val contractId: UUID, val competence: String, val billableMwh: BigDecimal, val priceBrlMwh: BigDecimal?)

@Service
class BillingService(
    private val jdbc: JdbcClient,
    private val contracts: ContractTermsJpaRepository,
    private val invoices: InvoiceJpaRepository,
    private val ledger: LedgerRepository,
    private val outbox: OutboxService,
    private val audit: AuditService,
    private val numbers: DocumentNumbers,
    private val clock: Clock,
) {
    private val log = LoggerFactory.getLogger(BillingService::class.java)

    @Transactional
    fun onContractActivated(orgId: UUID, c: ContractActivated, actor: String) {
        val counterpartyTable = if (c.type == "SALE") "customer_account" else "supplier"
        val nameColumn = if (c.type == "SALE") "legal_name" else "name"
        jdbc.sql(
            """insert into $counterpartyTable (id, org_id, $nameColumn, cnpj) values (:id, :org, :name, :doc)
               on conflict (id) do update set $nameColumn = excluded.$nameColumn, cnpj = excluded.cnpj, updated_at = now()
               where $counterpartyTable.org_id = excluded.org_id""",
        ).param("id", c.counterparty.id).param("org", orgId).param("name", c.counterparty.name).param("doc", c.counterparty.document).update()

        val upserted = jdbc.sql(
            """insert into contract_terms (id, org_id, code, type, counterparty_id, counterparty_name, submarket, start_date, end_date,
                   monthly_volume_mwh, price_brl_mwh, flexibility_pct, billing_day, payment_term_days, status)
               values (:id, :org, :code, :type, :cp, :cpName, :sub, :start, :end, :vol, :price, :flex, :day, :term, 'ACTIVE')
               on conflict (id) do update set code = excluded.code, counterparty_name = excluded.counterparty_name, start_date = excluded.start_date,
                   end_date = excluded.end_date, monthly_volume_mwh = excluded.monthly_volume_mwh, price_brl_mwh = excluded.price_brl_mwh,
                   flexibility_pct = excluded.flexibility_pct, billing_day = excluded.billing_day, payment_term_days = excluded.payment_term_days,
                   status = 'ACTIVE', terminated_at = null, updated_at = now()
               where contract_terms.org_id = excluded.org_id""",
        ).param("id", c.contractId).param("org", orgId).param("code", c.code).param("type", c.type).param("cp", c.counterparty.id)
            .param("cpName", c.counterparty.name).param("sub", c.submarket).param("start", c.startDate).param("end", c.endDate)
            .param("vol", c.monthlyVolumeMwh).param("price", c.priceBrlMwh).param("flex", c.flexibilityPct)
            .param("day", c.billingDay).param("term", c.paymentTermDays).update()
        if (upserted == 0) throw ConflictException("contract-tenant-mismatch", "contract ${c.contractId} belongs to another organization")

        val expected = EnergyInvoiceCalculator.amount(c.monthlyVolumeMwh, c.priceBrlMwh)
        val slots = BillingCalendar.slots(c.startDate, c.endDate, c.billingDay, c.paymentTermDays)
        val created = if (c.type == "SALE") {
            slots.sumOf { s ->
                jdbc.sql(
                    """insert into billing_schedule (id, org_id, contract_id, customer_id, competence, planned_issue_date, planned_due_date, expected_amount, status)
                       values (:id, :org, :contract, :customer, :comp, :issue, :due, :amount, 'PENDING') on conflict (contract_id, competence) do nothing""",
                ).param("id", UUID.randomUUID()).param("org", orgId).param("contract", c.contractId).param("customer", c.counterparty.id)
                    .param("comp", Competence.format(s.competence)).param("issue", s.plannedIssueDate).param("due", s.plannedDueDate)
                    .param("amount", expected).update()
            }
        } else {
            slots.sumOf { s ->
                jdbc.sql(
                    """insert into payable_schedule (id, org_id, contract_id, supplier_id, competence, planned_due_date, expected_amount, status)
                       values (:id, :org, :contract, :supplier, :comp, :due, :amount, 'PENDING') on conflict (contract_id, competence) do nothing""",
                ).param("id", UUID.randomUUID()).param("org", orgId).param("contract", c.contractId).param("supplier", c.counterparty.id)
                    .param("comp", Competence.format(s.competence)).param("due", s.plannedDueDate).param("amount", expected).update()
            }
        }
        audit.record(orgId, actor, "CONTRACT_ACTIVATED", "contract", c.contractId, null,
            mapOf("type" to c.type, "start" to c.startDate.toString(), "end" to c.endDate.toString()), mapOf("scheduleEntriesCreated" to created))
        log.info("contract {} ({}) activated: {} schedule entries created", c.code, c.type, created)
    }

    @Transactional
    fun onContractTerminated(orgId: UUID, contractId: UUID, terminatedAt: Instant, reason: String, actor: String) {
        val updated = jdbc.sql("update contract_terms set status = 'TERMINATED', terminated_at = :at, updated_at = now() where id = :id and org_id = :org")
            .param("at", java.sql.Timestamp.from(terminatedAt)).param("id", contractId).param("org", orgId).update()
        if (updated == 0) log.warn("terminated contract {} is unknown to financial-service; cancelling schedule anyway", contractId)
        val lastBillable = Competence.format(YearMonth.from(terminatedAt.atZone(clock.zone)))
        val billing = jdbc.sql("update billing_schedule set status = 'CANCELLED', updated_at = now() where org_id = :org and contract_id = :id and status = 'PENDING' and competence > :comp")
            .param("org", orgId).param("id", contractId).param("comp", lastBillable).update()
        val payable = jdbc.sql("update payable_schedule set status = 'CANCELLED', updated_at = now() where org_id = :org and contract_id = :id and status = 'PENDING' and competence > :comp")
            .param("org", orgId).param("id", contractId).param("comp", lastBillable).update()
        audit.record(orgId, actor, "CONTRACT_TERMINATED", "contract", contractId, null, mapOf("terminatedAt" to terminatedAt.toString()),
            mapOf("reason" to reason, "billingCancelled" to billing, "payableCancelled" to payable))
    }

    /** Returns null when the measurement is a duplicate for an already-invoiced contract/competence. */
    @Transactional
    fun onConsumptionMeasured(orgId: UUID, m: ConsumptionMeasured, actor: String): InvoiceEntity? {
        Competence.parse(m.competence)
        val existing = invoices.findActiveEnergyInvoice(m.contractId, m.competence)
        if (existing != null) {
            log.info("measurement {} ignored: invoice {} already issued for contract {} competence {}", m.measurementId, existing.number, m.contractId, m.competence)
            return null
        }
        val contract = contracts.findByIdAndOrgId(m.contractId, orgId) ?: throw ContractTermsUnknownException(m.contractId, m.competence)
        if (EnergyInvoiceCalculator.amount(m.billableMwh, m.priceBrlMwh).signum() == 0) {
            log.info("measurement {} has zero billable amount; no invoice issued", m.measurementId)
            return null
        }
        return issueEnergyInvoice(
            orgId, m.contractId, m.customerId, m.competence, m.billableMwh, m.priceBrlMwh,
            contract.paymentTermDays, contract.submarket, "EVENT", actor,
        )
    }

    @Transactional
    fun issueManual(caller: Caller, cmd: ManualInvoiceCommand): InvoiceEntity {
        Competence.parse(cmd.competence)
        val contract = contracts.findByIdAndOrgId(cmd.contractId, caller.orgId) ?: throw NotFoundException("contract", cmd.contractId)
        if (contract.type != "SALE") throw BusinessRuleException("not-a-sale-contract", "invoices can only be issued for SALE contracts")
        if (invoices.findActiveEnergyInvoice(cmd.contractId, cmd.competence) != null) {
            throw ConflictException("invoice-already-issued", "an invoice already exists for contract ${contract.code} competence ${cmd.competence}")
        }
        return issueEnergyInvoice(
            caller.orgId, contract.id, contract.counterpartyId, cmd.competence, cmd.billableMwh, cmd.priceBrlMwh ?: contract.priceBrlMwh,
            contract.paymentTermDays, contract.submarket, "MANUAL", caller.userId,
        )
    }

    private fun issueEnergyInvoice(
        orgId: UUID, contractId: UUID, customerId: UUID, competence: String, billableMwh: BigDecimal, price: BigDecimal,
        paymentTermDays: Int, submarket: String?, source: String, actor: String,
    ): InvoiceEntity {
        val amount = EnergyInvoiceCalculator.amount(billableMwh, price)
        if (amount.signum() <= 0) throw BusinessRuleException("zero-amount", "invoice amount must be positive")
        val today = LocalDate.now(clock)
        val seq = numbers.next(orgId, "NF")
        val invoice = InvoiceEntity(
            id = UUID.randomUUID(), orgId = orgId, number = "NF-${competence.replace("-", "")}-%06d".format(seq),
            kind = InvoiceKind.ENERGY, contractId = contractId, customerId = customerId, competence = competence,
            issueDate = today, dueDate = today.plusDays(paymentTermDays.toLong()), amount = amount, paidAmount = Money.ZERO,
            status = InvoiceStatus.OPEN, source = source,
        )
        invoices.saveAndFlush(invoice)
        jdbc.sql(
            """insert into invoice_item (id, invoice_id, description, quantity_mwh, unit_price_brl_mwh, amount)
               values (:id, :inv, :desc, :qty, :price, :amount)""",
        ).param("id", UUID.randomUUID()).param("inv", invoice.id)
            .param("desc", "Energia elétrica contratada – $competence${submarket?.let { " ($it)" } ?: ""}")
            .param("qty", billableMwh.setScale(Energy.SCALE)).param("price", price).param("amount", amount).update()
        val scheduled = jdbc.sql("update billing_schedule set status = 'INVOICED', invoice_id = :inv, updated_at = now() where org_id = :org and contract_id = :c and competence = :comp")
            .param("inv", invoice.id).param("org", orgId).param("c", contractId).param("comp", competence).update()
        if (scheduled == 0) {
            jdbc.sql(
                """insert into billing_schedule (id, org_id, contract_id, customer_id, competence, planned_issue_date, planned_due_date, expected_amount, status, invoice_id)
                   values (:id, :org, :c, :cust, :comp, :issue, :due, :amount, 'INVOICED', :inv)""",
            ).param("id", UUID.randomUUID()).param("org", orgId).param("c", contractId).param("cust", customerId).param("comp", competence)
                .param("issue", invoice.issueDate).param("due", invoice.dueDate).param("amount", amount).param("inv", invoice.id).update()
        }
        ledger.post(Postings.invoiceIssued(orgId, invoice.id, invoice.number, customerId, amount, today), actor)
        outbox.enqueue(
            orgId, Topics.INVOICE_ISSUED, invoice.id,
            mapOf(
                "invoiceId" to invoice.id.toString(), "number" to invoice.number, "contractId" to contractId.toString(),
                "customerId" to customerId.toString(), "competence" to competence, "amount" to Money.format(amount),
                "issueDate" to invoice.issueDate.toString(), "dueDate" to invoice.dueDate.toString(),
            ),
        )
        audit.record(orgId, actor, "INVOICE_ISSUED", "invoice", invoice.id, null, invoice.snapshot(), mapOf("source" to source))
        log.info("invoice {} issued for contract {} competence {} amount {}", invoice.number, contractId, competence, amount)
        return invoice
    }
}

/**
 * A measurement arrived before the contract activation it depends on (topics have no cross-topic ordering). Retryable:
 * the consumer backs off and retries until the activation is consumed, then routes the record to the DLQ.
 */
class ContractTermsUnknownException(val contractId: UUID, val competence: String) :
    RuntimeException("contract $contractId terms unknown for competence $competence; waiting for energy.contract.activated")
