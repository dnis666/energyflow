package com.energyflow.financial.application

import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.money
import com.energyflow.financial.domain.reconciliation.LedgerPayment
import com.energyflow.financial.domain.reconciliation.Reconciler
import com.energyflow.financial.domain.reconciliation.ReconciliationResult
import com.energyflow.financial.domain.reconciliation.StatementLine
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.sql.Timestamp
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.util.UUID

data class StatementLineInput(val providerReference: String, val amount: BigDecimal, val paidAt: Instant)

data class ReconciliationItemView(val result: String, val providerReference: String, val paymentId: UUID?, val ledgerAmount: BigDecimal?, val providerAmount: BigDecimal?)

data class ReconciliationReport(
    val statementId: UUID, val periodFrom: LocalDate, val periodTo: LocalDate, val source: String, val importedAt: OffsetDateTime,
    val summary: Map<String, Long>, val items: List<ReconciliationItemView>, val totalItems: Long,
)

@Service
class ReconciliationService(
    private val jdbc: JdbcClient,
    private val jdbcTemplate: JdbcTemplate,
    private val audit: AuditService,
    private val clock: Clock,
) {
    @Transactional
    fun import(caller: Caller, from: LocalDate, to: LocalDate, lines: List<StatementLineInput>, source: String = "IMPORT"): UUID {
        if (to.isBefore(from)) throw BusinessRuleException("invalid-period", "periodTo must not be before periodFrom")
        if (lines.size > 100_000) throw BusinessRuleException("statement-too-large", "statement exceeds 100000 lines")
        val statementId = UUID.randomUUID()
        jdbc.sql("insert into provider_statement (id, org_id, period_from, period_to, source, imported_by) values (:id, :org, :from, :to, :src, :by)")
            .param("id", statementId).param("org", caller.orgId).param("from", from).param("to", to).param("src", source).param("by", caller.userId).update()
        jdbcTemplate.batchUpdate("insert into provider_statement_line (statement_id, provider_reference, amount, paid_at) values (?, ?, ?, ?)", lines, 1000) { ps, l ->
            ps.setObject(1, statementId); ps.setString(2, l.providerReference); ps.setBigDecimal(3, l.amount.money()); ps.setTimestamp(4, Timestamp.from(l.paidAt))
        }
        val payments = paymentsInPeriod(caller.orgId, from, to)
        val items = Reconciler.reconcile(payments.map { LedgerPayment(it.first, it.second, it.third) }, lines.map { StatementLine(it.providerReference, it.amount.money()) })
        jdbcTemplate.batchUpdate(
            "insert into reconciliation_item (statement_id, org_id, result, provider_reference, payment_id, ledger_amount, provider_amount) values (?, ?, ?, ?, ?, ?, ?)",
            items, 1000,
        ) { ps, i ->
            ps.setObject(1, statementId); ps.setObject(2, caller.orgId); ps.setString(3, i.result.name); ps.setString(4, i.providerReference)
            ps.setObject(5, i.paymentId, java.sql.Types.OTHER); ps.setBigDecimal(6, i.ledgerAmount); ps.setBigDecimal(7, i.providerAmount)
        }
        val matched = items.filter { it.result == ReconciliationResult.MATCHED }.mapNotNull { it.paymentId }
        matched.chunked(1000).forEach { chunk ->
            jdbc.sql("update payment set reconciled = true where org_id = :org and id in (:ids)").param("org", caller.orgId).param("ids", chunk).update()
        }
        audit.record(caller.orgId, caller.userId, "STATEMENT_RECONCILED", "provider_statement", statementId, null,
            items.groupingBy { it.result.name }.eachCount(), mapOf("lines" to lines.size, "source" to source))
        return statementId
    }

    /**
     * Builds a provider statement from the confirmed payment records of the period and injects deliberate discrepancies so
     * the reconciliation has something to find: every 23rd payment is dropped (missing at provider), every 31st has its
     * amount reduced by R$ 0.10 (amount mismatch), and two unknown references are appended (missing in ledger).
     */
    fun simulate(caller: Caller, from: LocalDate, to: LocalDate): UUID {
        val payments = paymentsInPeriodWithDate(caller.orgId, from, to)
        val lines = mutableListOf<StatementLineInput>()
        payments.forEachIndexed { idx, p ->
            val n = idx + 1
            when {
                n % 23 == 0 -> Unit
                n % 31 == 0 -> lines += StatementLineInput(p.reference, (p.amount - BigDecimal("0.10")).money(), p.paidAt)
                else -> lines += StatementLineInput(p.reference, p.amount, p.paidAt)
            }
        }
        val at = to.atStartOfDay(clock.zone).toInstant()
        lines += StatementLineInput("PSP-SIM-${from}-A", BigDecimal("1532.40"), at)
        lines += StatementLineInput("PSP-SIM-${from}-B", BigDecimal("87.15"), at)
        return import(caller, from, to, lines, "SIMULATED")
    }

    private data class PeriodPayment(val id: UUID, val reference: String, val amount: BigDecimal, val paidAt: Instant)

    private fun periodBounds(from: LocalDate, to: LocalDate) =
        from.atStartOfDay(clock.zone).toOffsetDateTime() to to.plusDays(1).atStartOfDay(clock.zone).toOffsetDateTime()

    private fun paymentsInPeriodWithDate(orgId: UUID, from: LocalDate, to: LocalDate): List<PeriodPayment> {
        val (start, end) = periodBounds(from, to)
        return jdbc.sql(
            """select id, provider_reference, amount, paid_at from payment
               where org_id = :org and paid_at >= :start and paid_at < :end and method in ('PIX', 'BOLETO', 'TED') order by paid_at, id""",
        ).param("org", orgId).param("start", start).param("end", end)
            .query { rs, _ -> PeriodPayment(rs.getObject(1, UUID::class.java), rs.getString(2), rs.getBigDecimal(3), rs.getObject(4, OffsetDateTime::class.java).toInstant()) }
            .list()
    }

    private fun paymentsInPeriod(orgId: UUID, from: LocalDate, to: LocalDate): List<Triple<UUID, String, BigDecimal>> =
        paymentsInPeriodWithDate(orgId, from, to).map { Triple(it.id, it.reference, it.amount) }

    fun report(orgId: UUID, statementId: UUID, result: String?, limit: Int, offset: Long): ReconciliationReport {
        val header = jdbc.sql("select period_from, period_to, source, imported_at from provider_statement where org_id = :org and id = :id")
            .param("org", orgId).param("id", statementId)
            .query { rs, _ -> listOf(rs.getObject(1, LocalDate::class.java), rs.getObject(2, LocalDate::class.java), rs.getString(3), rs.getObject(4, OffsetDateTime::class.java)) }
            .optional().orElseThrow { NotFoundException("statement", statementId) }
        val summary = ReconciliationResult.entries.associate { it.name to 0L }.toMutableMap()
        jdbc.sql("select result, count(*) from reconciliation_item where statement_id = :id group by result").param("id", statementId)
            .query { rs, _ -> summary[rs.getString(1)] = rs.getLong(2) }.list()
        val where = "statement_id = :id" + (result?.let { " and result = :result" } ?: "")
        val params = buildMap<String, Any> { put("id", statementId); result?.let { put("result", it) } }
        val total = jdbc.sql("select count(*) from reconciliation_item where $where").params(params).query(Long::class.java).single()
        val items = jdbc.sql("select result, provider_reference, payment_id, ledger_amount, provider_amount from reconciliation_item where $where order by case when result = 'MATCHED' then 1 else 0 end, id limit :limit offset :offset")
            .params(params).param("limit", limit).param("offset", offset)
            .query { rs, _ -> ReconciliationItemView(rs.getString(1), rs.getString(2), rs.getObject(3, UUID::class.java), rs.getBigDecimal(4), rs.getBigDecimal(5)) }.list()
        return ReconciliationReport(statementId, header[0] as LocalDate, header[1] as LocalDate, header[2] as String, header[3] as OffsetDateTime, summary, items, total)
    }

    fun listStatements(orgId: UUID): List<Map<String, Any?>> =
        jdbc.sql(
            """select s.id, s.period_from, s.period_to, s.source, s.imported_by, s.imported_at,
                      count(r.id) filter (where r.result <> 'MATCHED') as discrepancies, count(r.id) as items
               from provider_statement s left join reconciliation_item r on r.statement_id = s.id
               where s.org_id = :org group by s.id order by s.imported_at desc limit 100""",
        ).param("org", orgId).query { rs, _ ->
            mapOf(
                "id" to rs.getObject(1, UUID::class.java), "periodFrom" to rs.getObject(2, LocalDate::class.java).toString(),
                "periodTo" to rs.getObject(3, LocalDate::class.java).toString(), "source" to rs.getString(4), "importedBy" to rs.getString(5),
                "importedAt" to rs.getObject(6, OffsetDateTime::class.java).toString(), "discrepancies" to rs.getLong(7), "items" to rs.getLong(8),
            )
        }.list()
}
