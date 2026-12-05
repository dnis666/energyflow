package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.InvoiceEntity
import com.energyflow.financial.adapters.out.persistence.InvoiceJpaRepository
import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.config.Topics
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.receivables.AgingBucket
import com.energyflow.financial.domain.receivables.InstallmentPlanner
import com.energyflow.financial.domain.receivables.InvoiceKind
import com.energyflow.financial.domain.receivables.InvoiceStatus
import com.energyflow.financial.domain.receivables.LateFee
import com.energyflow.financial.domain.receivables.LateFeeCalculator
import com.energyflow.financial.domain.receivables.ReceivableRules
import com.energyflow.financial.domain.sumMoney
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.UUID

data class InvoiceRow(
    val id: UUID, val number: String, val kind: String, val contractId: UUID?, val customerId: UUID, val customerName: String?,
    val competence: String?, val issueDate: LocalDate, val dueDate: LocalDate, val amount: BigDecimal, val paidAmount: BigDecimal,
    val status: String, val source: String, val installmentPlanId: UUID?, val installmentNumber: Int?, val version: Long,
) {
    val outstanding: BigDecimal get() = if (status in RECEIVABLE) (amount - paidAmount) else Money.ZERO

    companion object {
        val RECEIVABLE = setOf("OPEN", "PARTIALLY_PAID", "OVERDUE")
    }
}

data class InvoiceFilter(
    val status: String?, val customerId: UUID?, val competence: String?, val kind: String?, val dueFrom: LocalDate?, val dueTo: LocalDate?,
)

data class AgingRow(val bucket: AgingBucket, val count: Long, val outstanding: BigDecimal)

data class InstallmentPlanCommand(val invoiceIds: List<UUID>, val installments: Int, val firstDueDate: LocalDate, val includeLateFees: Boolean)

data class InstallmentPlanView(
    val id: UUID, val customerId: UUID, val principal: BigDecimal, val lateFees: BigDecimal, val total: BigDecimal,
    val installments: List<InvoiceRow>, val renegotiatedInvoiceIds: List<UUID>,
)

@Service
class ReceivablesService(
    private val jdbc: JdbcClient,
    private val invoices: InvoiceJpaRepository,
    private val ledger: LedgerRepository,
    private val outbox: OutboxService,
    private val audit: AuditService,
    private val numbers: DocumentNumbers,
    private val retry: TransactionRetry,
    private val clock: Clock,
) {
    private val log = LoggerFactory.getLogger(ReceivablesService::class.java)

    private val selectInvoice = """
        select i.id, i.number, i.kind, i.contract_id, i.customer_id, c.legal_name, i.competence, i.issue_date, i.due_date, i.amount,
               i.paid_amount, i.status, i.source, i.installment_plan_id, i.installment_number, i.version
        from invoice i left join customer_account c on c.id = i.customer_id
    """.trimIndent()

    private val invoiceMapper = org.springframework.jdbc.core.RowMapper { rs, _ ->
        InvoiceRow(
            rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3), rs.getObject(4, UUID::class.java), rs.getObject(5, UUID::class.java),
            rs.getString(6), rs.getString(7), rs.getObject(8, LocalDate::class.java), rs.getObject(9, LocalDate::class.java), rs.getBigDecimal(10),
            rs.getBigDecimal(11), rs.getString(12), rs.getString(13), rs.getObject(14, UUID::class.java), rs.getObject(15) as Int?, rs.getLong(16),
        )
    }

    fun list(orgId: UUID, f: InvoiceFilter, orderBy: String, limit: Int, offset: Long): Pair<List<InvoiceRow>, Long> {
        val where = StringBuilder("i.org_id = :org")
        val params = mutableMapOf<String, Any>("org" to orgId)
        f.status?.let { where.append(" and i.status = :status"); params["status"] = it }
        f.customerId?.let { where.append(" and i.customer_id = :customer"); params["customer"] = it }
        f.competence?.let { where.append(" and i.competence = :comp"); params["comp"] = it }
        f.kind?.let { where.append(" and i.kind = :kind"); params["kind"] = it }
        f.dueFrom?.let { where.append(" and i.due_date >= :dueFrom"); params["dueFrom"] = it }
        f.dueTo?.let { where.append(" and i.due_date <= :dueTo"); params["dueTo"] = it }
        val total = jdbc.sql("select count(*) from invoice i where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql("$selectInvoice where $where order by $orderBy, i.id limit :limit offset :offset")
            .params(params).param("limit", limit).param("offset", offset).query(invoiceMapper).list()
        return rows to total
    }

    fun get(orgId: UUID, id: UUID): InvoiceRow =
        jdbc.sql("$selectInvoice where i.org_id = :org and i.id = :id").param("org", orgId).param("id", id).query(invoiceMapper).optional()
            .orElseThrow { NotFoundException("invoice", id) }

    fun items(invoiceId: UUID): List<Map<String, Any?>> =
        jdbc.sql("select description, quantity_mwh, unit_price_brl_mwh, amount from invoice_item where invoice_id = :id order by description")
            .param("id", invoiceId).query { rs, _ ->
                mapOf(
                    "description" to rs.getString(1), "quantityMwh" to rs.getBigDecimal(2)?.toPlainString(),
                    "unitPriceBrlMwh" to rs.getBigDecimal(3)?.toPlainString(), "amount" to rs.getBigDecimal(4).toPlainString(),
                )
            }.list()

    fun aging(orgId: UUID, asOf: LocalDate): List<AgingRow> {
        val rows = jdbc.sql(
            """select case when :asOf - due_date < 0 then 'NOT_DUE'
                           when :asOf - due_date <= 30 then 'DAYS_0_30'
                           when :asOf - due_date <= 60 then 'DAYS_31_60'
                           when :asOf - due_date <= 90 then 'DAYS_61_90'
                           else 'DAYS_90_PLUS' end as bucket,
                      count(*), coalesce(sum(amount - paid_amount), 0)
               from invoice where org_id = :org and status in ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
               group by 1""",
        ).param("org", orgId).param("asOf", asOf).query { rs, _ -> AgingRow(AgingBucket.valueOf(rs.getString(1)), rs.getLong(2), rs.getBigDecimal(3)) }
            .list().associateBy { it.bucket }
        return AgingBucket.entries.map { rows[it] ?: AgingRow(it, 0, Money.ZERO) }
    }

    fun lateFeeQuote(orgId: UUID, invoiceId: UUID, asOf: LocalDate): Pair<InvoiceRow, LateFee> {
        val inv = get(orgId, invoiceId)
        return inv to LateFeeCalculator.calculate(inv.outstanding, inv.dueDate, asOf)
    }

    /** Marks past-due receivables as OVERDUE and publishes financial.invoice.overdue.v1 once per transition. */
    fun markOverdue(orgId: UUID?, asOf: LocalDate, actor: String): Int {
        val ids = jdbc.sql(
            """select id, org_id from invoice where status in ('OPEN', 'PARTIALLY_PAID') and due_date < :asOf
               ${if (orgId != null) "and org_id = :org" else ""} order by due_date""",
        ).param("asOf", asOf).apply { if (orgId != null) param("org", orgId) }
            .query { rs, _ -> rs.getObject(1, UUID::class.java) to rs.getObject(2, UUID::class.java) }.list()
        var changed = 0
        for ((id, org) in ids) {
            val done = retry.run {
                val inv = invoices.findByIdAndOrgId(id, org) ?: return@run false
                if (!ReceivableRules.shouldBecomeOverdue(inv.status, inv.dueDate, asOf)) return@run false
                val before = inv.snapshot()
                inv.status = InvoiceStatus.OVERDUE
                inv.updatedAt = Instant.now(clock)
                invoices.saveAndFlush(inv)
                outbox.enqueue(
                    org, Topics.INVOICE_OVERDUE, inv.id,
                    mapOf(
                        "invoiceId" to inv.id.toString(), "customerId" to inv.customerId.toString(), "amount" to Money.format(inv.amount),
                        "outstanding" to Money.format(inv.outstanding), "dueDate" to inv.dueDate.toString(),
                        "daysOverdue" to ChronoUnit.DAYS.between(inv.dueDate, asOf),
                    ),
                )
                audit.record(org, actor, "INVOICE_OVERDUE", "invoice", inv.id, before, inv.snapshot())
                true
            }
            if (done) changed++
        }
        if (changed > 0) log.info("overdue scan as of {} marked {} invoices", asOf, changed)
        return changed
    }

    @Transactional
    fun createInstallmentPlan(caller: Caller, cmd: InstallmentPlanCommand): InstallmentPlanView {
        if (cmd.invoiceIds.isEmpty()) throw BusinessRuleException("no-invoices", "at least one invoice is required")
        val today = LocalDate.now(clock)
        if (cmd.firstDueDate.isBefore(today)) throw BusinessRuleException("invalid-first-due-date", "first due date cannot be in the past")
        val originals = invoices.findByOrgIdAndIdIn(caller.orgId, cmd.invoiceIds.distinct())
        if (originals.size != cmd.invoiceIds.distinct().size) throw NotFoundException("invoice", cmd.invoiceIds.filterNot { id -> originals.any { it.id == id } }.first())
        if (originals.map { it.customerId }.distinct().size != 1) throw BusinessRuleException("mixed-customers", "all invoices must belong to the same customer")
        originals.firstOrNull { it.status != InvoiceStatus.OVERDUE }?.let {
            throw BusinessRuleException("invoice-not-overdue", "only OVERDUE invoices can be renegotiated (${it.number} is ${it.status})")
        }
        val customerId = originals.first().customerId
        val principal = originals.map { it.outstanding }.sumMoney()
        val lateFees = if (cmd.includeLateFees) originals.map { LateFeeCalculator.calculate(it.outstanding, it.dueDate, today).total }.sumMoney() else Money.ZERO
        val total = principal + lateFees
        val split = InstallmentPlanner.split(total, cmd.installments, cmd.firstDueDate)
        val planId = UUID.randomUUID()
        jdbc.sql(
            """insert into installment_plan (id, org_id, customer_id, principal, late_fees, total, installments, first_due_date, created_by)
               values (:id, :org, :cust, :principal, :fees, :total, :n, :first, :by)""",
        ).param("id", planId).param("org", caller.orgId).param("cust", customerId).param("principal", principal).param("fees", lateFees)
            .param("total", total).param("n", cmd.installments).param("first", cmd.firstDueDate).param("by", caller.userId).update()

        for (inv in originals) {
            val before = inv.snapshot()
            inv.status = InvoiceStatus.RENEGOTIATED
            inv.updatedAt = Instant.now(clock)
            invoices.saveAndFlush(inv)
            jdbc.sql("insert into installment_plan_origin (plan_id, invoice_id, outstanding) values (:plan, :inv, :out)")
                .param("plan", planId).param("inv", inv.id).param("out", ReceivableRules.outstanding(inv.amount, inv.paidAmount)).update()
            audit.record(caller.orgId, caller.userId, "INVOICE_RENEGOTIATED", "invoice", inv.id, before, inv.snapshot(), mapOf("installmentPlanId" to planId))
        }
        val created = split.map { inst ->
            val seq = numbers.next(caller.orgId, "PC")
            InvoiceEntity(
                id = UUID.randomUUID(), orgId = caller.orgId, number = "PC-%06d-%02d".format(seq, inst.number), kind = InvoiceKind.INSTALLMENT,
                contractId = originals.first().contractId, customerId = customerId, competence = null, issueDate = today, dueDate = inst.dueDate,
                amount = inst.amount, paidAmount = Money.ZERO, status = InvoiceStatus.OPEN, source = "SYSTEM",
                originInvoiceId = originals.first().id, installmentPlanId = planId, installmentNumber = inst.number,
            )
        }
        invoices.saveAllAndFlush(created)
        if (lateFees.signum() > 0) {
            ledger.post(Postings.lateFee(caller.orgId, planId, "parcelamento $planId", customerId, lateFees, today), caller.userId)
        }
        audit.record(caller.orgId, caller.userId, "INSTALLMENT_PLAN_CREATED", "installment_plan", planId, null,
            mapOf("principal" to Money.format(principal), "lateFees" to Money.format(lateFees), "installments" to cmd.installments))
        return getInstallmentPlan(caller.orgId, planId)
    }

    fun getInstallmentPlan(orgId: UUID, planId: UUID): InstallmentPlanView {
        val plan = jdbc.sql("select customer_id, principal, late_fees, total from installment_plan where org_id = :org and id = :id")
            .param("org", orgId).param("id", planId)
            .query { rs, _ -> listOf(rs.getObject(1, UUID::class.java), rs.getBigDecimal(2), rs.getBigDecimal(3), rs.getBigDecimal(4)) }
            .optional().orElseThrow { NotFoundException("installment plan", planId) }
        val installments = jdbc.sql("$selectInvoice where i.org_id = :org and i.installment_plan_id = :plan order by i.installment_number")
            .param("org", orgId).param("plan", planId).query(invoiceMapper).list()
        val renegotiated = jdbc.sql("select invoice_id from installment_plan_origin where plan_id = :plan order by invoice_id")
            .param("plan", planId).query { rs, _ -> rs.getObject(1, UUID::class.java) }.list()
        return InstallmentPlanView(planId, plan[0] as UUID, plan[1] as BigDecimal, plan[2] as BigDecimal, plan[3] as BigDecimal, installments, renegotiated)
    }
}
