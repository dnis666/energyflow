package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Competence
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.ledger.Accounts
import com.energyflow.financial.domain.reporting.FinancialMetrics
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.time.Clock
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import java.util.UUID

data class CashFlowMonth(
    val month: String,
    val realizedInflow: BigDecimal, val realizedOutflow: BigDecimal,
    val projectedReceivables: BigDecimal, val projectedScheduledBilling: BigDecimal,
    val projectedPayables: BigDecimal, val projectedScheduledPayables: BigDecimal,
) {
    val realizedNet: BigDecimal get() = realizedInflow - realizedOutflow
    val projectedNet: BigDecimal get() = projectedReceivables + projectedScheduledBilling - projectedPayables - projectedScheduledPayables
}

data class CreditExposure(
    val customerId: UUID, val customerName: String, val cnpj: String, val riskRating: String?, val creditLimit: BigDecimal,
    val outstanding: BigDecimal, val overdue: BigDecimal, val scheduledNext3Months: BigDecimal,
) {
    val exposure: BigDecimal get() = outstanding + scheduledNext3Months
    val utilizationPct: BigDecimal? get() = FinancialMetrics.percentage(exposure, creditLimit)
    val availableLimit: BigDecimal get() = creditLimit - exposure
}

data class MonthlyFigure(val month: String, val revenueRecognized: BigDecimal, val invoiced: BigDecimal, val received: BigDecimal, val settlementResult: BigDecimal)

data class Dashboard(
    val from: String, val to: String, val asOf: LocalDate, val months: List<MonthlyFigure>,
    val revenueRecognized: BigDecimal, val received: BigDecimal, val arOutstanding: BigDecimal, val lateFeesOutstanding: BigDecimal,
    val overdueAmount: BigDecimal, val overdueCount: Long, val dsoDays: BigDecimal?, val apOutstanding: BigDecimal, val cashPosition: BigDecimal,
    val settlementResult: BigDecimal, val defaultRatePct: BigDecimal?, val computedInMs: Long,
)

@Service
class ReportingService(private val jdbc: JdbcClient, private val ledger: LedgerRepository, private val clock: Clock) {

    private fun parseRange(from: String?, to: String?, defaultMonths: Long, forward: Boolean): Pair<YearMonth, YearMonth> {
        val now = YearMonth.now(clock)
        val f = from?.let { Competence.parse(it) } ?: if (forward) now.minusMonths(defaultMonths - 1) else now.minusMonths(defaultMonths - 1)
        val t = to?.let { Competence.parse(it) } ?: if (forward) now.plusMonths(defaultMonths) else now
        if (t.isBefore(f)) throw BusinessRuleException("invalid-period", "'to' must not be before 'from'")
        if (ChronoUnit.MONTHS.between(f, t) > 60) throw BusinessRuleException("period-too-long", "maximum range is 60 months")
        return f to t
    }

    private fun monthMap(sql: String, params: Map<String, Any>): Map<String, BigDecimal> =
        jdbc.sql(sql).params(params).query { rs, _ -> rs.getString(1) to rs.getBigDecimal(2) }.list().toMap()

    fun cashFlow(orgId: UUID, from: String?, to: String?): List<CashFlowMonth> {
        val (f, t) = parseRange(from, to, 6, forward = true)
        val start = f.atDay(1)
        val end = t.atEndOfMonth()
        val today = LocalDate.now(clock)
        val current = Competence.format(YearMonth.from(today))
        val p = mapOf("org" to orgId, "start" to start, "end" to end, "today" to today, "current" to current)
        val inflow = monthMap(
            """select to_char(entry_date, 'YYYY-MM'), sum(amount) from journal_line
               where org_id = :org and account_code = '${Accounts.BANK}' and side = 'D' and entry_date between :start and :end group by 1""", p,
        )
        val outflow = monthMap(
            """select to_char(entry_date, 'YYYY-MM'), sum(amount) from journal_line
               where org_id = :org and account_code = '${Accounts.BANK}' and side = 'C' and entry_date between :start and :end group by 1""", p,
        )
        // Past-due open items are projected into the current month.
        val receivables = monthMap(
            """select greatest(to_char(due_date, 'YYYY-MM'), :current), sum(amount - paid_amount) from invoice
               where org_id = :org and status in ('OPEN', 'PARTIALLY_PAID', 'OVERDUE') and due_date <= :end group by 1""", p,
        )
        val billing = monthMap(
            """select greatest(to_char(planned_due_date, 'YYYY-MM'), :current), sum(expected_amount) from billing_schedule
               where org_id = :org and status = 'PENDING' and planned_due_date <= :end group by 1""", p,
        )
        val payables = monthMap(
            """select greatest(to_char(due_date, 'YYYY-MM'), :current), sum(amount - paid_amount) from supplier_bill
               where org_id = :org and status <> 'PAID' and due_date <= :end group by 1""", p,
        )
        val scheduledPayables = monthMap(
            """select greatest(to_char(planned_due_date, 'YYYY-MM'), :current), sum(expected_amount) from payable_schedule
               where org_id = :org and status = 'PENDING' and planned_due_date <= :end group by 1""", p,
        )
        return Competence.range(f, t).map { ym ->
            val m = Competence.format(ym)
            val projected = m >= current
            CashFlowMonth(
                m, inflow[m] ?: Money.ZERO, outflow[m] ?: Money.ZERO,
                if (projected) receivables[m] ?: Money.ZERO else Money.ZERO,
                if (projected) billing[m] ?: Money.ZERO else Money.ZERO,
                if (projected) payables[m] ?: Money.ZERO else Money.ZERO,
                if (projected) scheduledPayables[m] ?: Money.ZERO else Money.ZERO,
            )
        }
    }

    private val exposureSql = """
        with open_ar as (
            select customer_id, sum(amount - paid_amount) as outstanding,
                   sum(case when status = 'OVERDUE' then amount - paid_amount else 0 end) as overdue
            from invoice where org_id = :org and status in ('OPEN', 'PARTIALLY_PAID', 'OVERDUE') group by customer_id
        ), sched as (
            select customer_id, sum(expected_amount) as scheduled from billing_schedule
            where org_id = :org and status = 'PENDING' and planned_issue_date >= :today and planned_issue_date < :horizon group by customer_id
        )
        select c.id, c.legal_name, c.cnpj, c.risk_rating, c.credit_limit,
               coalesce(a.outstanding, 0), coalesce(a.overdue, 0), coalesce(s.scheduled, 0)
        from customer_account c
        left join open_ar a on a.customer_id = c.id
        left join sched s on s.customer_id = c.id
        where c.org_id = :org
    """.trimIndent()

    private fun exposureRows(orgId: UUID, extraWhere: String, extra: Map<String, Any>, order: String, limit: Int): List<CreditExposure> {
        val today = LocalDate.now(clock)
        return jdbc.sql("$exposureSql $extraWhere $order limit :limit")
            .params(extra).param("org", orgId).param("today", today).param("horizon", today.plusMonths(3)).param("limit", limit)
            .query { rs, _ ->
                CreditExposure(
                    rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5),
                    rs.getBigDecimal(6), rs.getBigDecimal(7), rs.getBigDecimal(8),
                )
            }.list()
    }

    fun creditExposure(orgId: UUID, customerId: UUID): CreditExposure =
        exposureRows(orgId, "and c.id = :customer", mapOf("customer" to customerId), "", 1).firstOrNull() ?: throw NotFoundException("customer", customerId)

    /** Customers ranked by exposure / credit limit (customers without a limit and with exposure rank first). */
    fun topRisk(orgId: UUID, limit: Int): List<CreditExposure> =
        exposureRows(
            orgId, "and (coalesce(a.outstanding, 0) + coalesce(s.scheduled, 0)) > 0", emptyMap(),
            """order by case when c.credit_limit = 0 then null else (coalesce(a.outstanding, 0) + coalesce(s.scheduled, 0)) / c.credit_limit end desc nulls first,
                        coalesce(a.overdue, 0) desc, c.id""",
            limit,
        )

    fun dashboard(orgId: UUID, from: String?, to: String?): Dashboard {
        val started = System.nanoTime()
        val (f, t) = parseRange(from, to, 12, forward = false)
        val start = f.atDay(1)
        val end = t.atEndOfMonth()
        val today = LocalDate.now(clock)
        val startTs = start.atStartOfDay(clock.zone).toOffsetDateTime()
        val endTs = end.plusDays(1).atStartOfDay(clock.zone).toOffsetDateTime()
        val p = mapOf("org" to orgId, "start" to start, "end" to end, "startTs" to startTs, "endTs" to endTs, "today" to today,
            "fromComp" to Competence.format(f), "toComp" to Competence.format(t))

        val revenue = monthMap(
            """select to_char(entry_date, 'YYYY-MM'), sum(case when side = 'C' then amount else -amount end) from journal_line
               where org_id = :org and account_code = '${Accounts.ENERGY_REVENUE}' and entry_date between :start and :end group by 1""", p,
        )
        val invoiced = monthMap(
            """select to_char(issue_date, 'YYYY-MM'), sum(amount) from invoice
               where org_id = :org and kind = 'ENERGY' and status <> 'CANCELLED' and issue_date between :start and :end group by 1""", p,
        )
        val received = monthMap(
            """select to_char(paid_at at time zone '${clock.zone.id}', 'YYYY-MM'), sum(amount) from payment
               where org_id = :org and paid_at >= :startTs and paid_at < :endTs group by 1""", p,
        )
        val settlement = monthMap(
            "select competence, sum(amount) from settlement where org_id = :org and competence between :fromComp and :toComp group by 1", p,
        )
        val months = Competence.range(f, t).map { ym ->
            val m = Competence.format(ym)
            MonthlyFigure(m, revenue[m] ?: Money.ZERO, invoiced[m] ?: Money.ZERO, received[m] ?: Money.ZERO, settlement[m] ?: Money.ZERO)
        }

        val ar = jdbc.sql(
            """select coalesce(sum(amount - paid_amount) filter (where kind <> 'LATE_FEE'), 0),
                      coalesce(sum(amount - paid_amount) filter (where kind = 'LATE_FEE'), 0),
                      coalesce(sum(amount - paid_amount) filter (where kind <> 'LATE_FEE' and status = 'OVERDUE'), 0),
                      count(*) filter (where kind <> 'LATE_FEE' and status = 'OVERDUE')
               from invoice where org_id = :org and status in ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')""",
        ).params(p).query { rs, _ -> listOf(rs.getBigDecimal(1), rs.getBigDecimal(2), rs.getBigDecimal(3), rs.getLong(4)) }.single()
        val ap = jdbc.sql("select coalesce(sum(amount - paid_amount), 0) from supplier_bill where org_id = :org and status <> 'PAID'")
            .params(p).query(BigDecimal::class.java).single()
        // Default rate: share of the amount that fell due in the period (non-late-fee receivables) that is still unpaid and overdue.
        val due = jdbc.sql(
            """select coalesce(sum(amount), 0), coalesce(sum(amount - paid_amount) filter (where status = 'OVERDUE'), 0)
               from invoice where org_id = :org and kind <> 'LATE_FEE' and status not in ('CANCELLED', 'RENEGOTIATED')
               and due_date between :start and least(:end, :today)""",
        ).params(p).query { rs, _ -> rs.getBigDecimal(1) to rs.getBigDecimal(2) }.single()
        val cash = ledger.accountBalance(orgId, Accounts.BANK, today)

        val revenueTotal = months.fold(Money.ZERO) { a, m -> a + m.revenueRecognized }
        val days = ChronoUnit.DAYS.between(start, minOf(end, today)) + 1
        val arOutstanding = ar[0] as BigDecimal
        return Dashboard(
            from = Competence.format(f), to = Competence.format(t), asOf = today, months = months,
            revenueRecognized = revenueTotal,
            received = months.fold(Money.ZERO) { a, m -> a + m.received },
            arOutstanding = arOutstanding, lateFeesOutstanding = ar[1] as BigDecimal,
            overdueAmount = ar[2] as BigDecimal, overdueCount = ar[3] as Long,
            dsoDays = FinancialMetrics.dso(arOutstanding, revenueTotal, days),
            apOutstanding = ap, cashPosition = cash,
            settlementResult = months.fold(Money.ZERO) { a, m -> a + m.settlementResult },
            defaultRatePct = FinancialMetrics.percentage(due.second, due.first),
            computedInMs = (System.nanoTime() - started) / 1_000_000,
        )
    }

    fun settlements(orgId: UUID, from: String?, to: String?): List<Map<String, Any?>> {
        val (f, t) = parseRange(from, to, 12, forward = false)
        return jdbc.sql(
            """select id, competence, submarket, purchased_mwh, sold_mwh, net_position_mwh, pld_brl_mwh, amount, direction, settled_at, simulated
               from settlement where org_id = :org and competence between :f and :t order by competence, submarket""",
        ).param("org", orgId).param("f", Competence.format(f)).param("t", Competence.format(t)).query { rs, _ ->
            mapOf(
                "id" to rs.getObject(1, UUID::class.java), "competence" to rs.getString(2), "submarket" to rs.getString(3),
                "purchasedMwh" to rs.getBigDecimal(4).toPlainString(), "soldMwh" to rs.getBigDecimal(5).toPlainString(),
                "netPositionMwh" to rs.getBigDecimal(6).toPlainString(), "pldBrlMwh" to rs.getBigDecimal(7).toPlainString(),
                "amount" to rs.getBigDecimal(8).toPlainString(), "direction" to rs.getString(9),
                "settledAt" to rs.getObject(10, java.time.OffsetDateTime::class.java).toInstant().toString(), "simulated" to rs.getBoolean(11),
            )
        }.list()
    }
}
