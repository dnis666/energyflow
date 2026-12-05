package com.energyflow.financial.adapters.out.persistence

import com.energyflow.financial.application.CorrelationId
import com.energyflow.financial.domain.ledger.JournalEntry
import com.energyflow.financial.domain.ledger.SourceType
import com.energyflow.financial.domain.ledger.TrialBalanceRow
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Repository
import java.math.BigDecimal
import java.sql.Date
import java.sql.Types
import java.time.LocalDate
import java.time.OffsetDateTime
import java.util.UUID

data class StoredLine(val accountCode: String, val accountName: String, val side: String, val amount: BigDecimal, val customerId: UUID?)

data class StoredEntry(
    val id: UUID,
    val orgId: UUID,
    val entryDate: LocalDate,
    val description: String,
    val sourceType: String,
    val sourceId: UUID,
    val reversalOf: UUID?,
    val reversedBy: UUID?,
    val correlationId: String?,
    val createdBy: String,
    val postedAt: OffsetDateTime,
    val lines: List<StoredLine>,
)

data class AccountRow(val code: String, val name: String, val type: String, val normalSide: String)

data class TrialBalanceLine(val code: String, val name: String, val type: String, val debits: BigDecimal, val credits: BigDecimal)

@Repository
class LedgerRepository(private val jdbc: JdbcClient, private val jdbcTemplate: JdbcTemplate) {

    /** Inserts the entry and its lines. Returns false when an entry for the same source already exists (idempotent posting). */
    fun post(entry: JournalEntry, createdBy: String): Boolean {
        val inserted = jdbc.sql(
            """insert into journal_entry (id, org_id, entry_date, description, source_type, source_id, reversal_of, correlation_id, created_by)
               values (:id, :org, :date, :desc, :type, :source, :rev, :corr, :by)
               on conflict (org_id, source_type, source_id) do nothing""",
        )
            .param("id", entry.id).param("org", entry.orgId).param("date", entry.entryDate).param("desc", entry.description)
            .param("type", entry.sourceType.name).param("source", entry.sourceId).param("rev", entry.reversalOf)
            .param("corr", CorrelationId.current()).param("by", createdBy)
            .update()
        if (inserted == 0) return false
        insertLines(listOf(entry))
        return true
    }

    /** Bulk posting for the seed loader; callers must filter out entries that already exist. */
    fun postBatch(entries: List<JournalEntry>, createdBy: String, correlationId: String) {
        if (entries.isEmpty()) return
        jdbcTemplate.batchUpdate(
            """insert into journal_entry (id, org_id, entry_date, description, source_type, source_id, reversal_of, correlation_id, created_by)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            entries, 1000,
        ) { ps, e ->
            ps.setObject(1, e.id); ps.setObject(2, e.orgId); ps.setDate(3, Date.valueOf(e.entryDate)); ps.setString(4, e.description)
            ps.setString(5, e.sourceType.name); ps.setObject(6, e.sourceId); ps.setObject(7, e.reversalOf, Types.OTHER)
            ps.setString(8, correlationId); ps.setString(9, createdBy)
        }
        insertLines(entries)
    }

    private fun insertLines(entries: List<JournalEntry>) {
        val rows = entries.flatMap { e -> e.lines.map { e to it } }
        jdbcTemplate.batchUpdate(
            "insert into journal_line (entry_id, org_id, entry_date, account_code, side, amount, customer_id) values (?, ?, ?, ?, ?, ?, ?)",
            rows, 2000,
        ) { ps, (e, l) ->
            ps.setObject(1, e.id); ps.setObject(2, e.orgId); ps.setDate(3, Date.valueOf(e.entryDate)); ps.setString(4, l.account)
            ps.setString(5, l.side.name); ps.setBigDecimal(6, l.amount); ps.setObject(7, l.customerId, Types.OTHER)
        }
    }

    fun existingSources(sourceTypes: Collection<SourceType>): Set<String> =
        jdbc.sql("select org_id, source_type, source_id from journal_entry where source_type in (:types)")
            .param("types", sourceTypes.map { it.name })
            .query { rs, _ -> "${rs.getString(1)}|${rs.getString(2)}|${rs.getString(3)}" }
            .set()

    fun accounts(): List<AccountRow> =
        jdbc.sql("select code, name, type, normal_side from account order by code")
            .query { rs, _ -> AccountRow(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)) }.list()

    fun findEntry(orgId: UUID, id: UUID): StoredEntry? {
        val header = jdbc.sql(
            """select e.id, e.org_id, e.entry_date, e.description, e.source_type, e.source_id, e.reversal_of,
                      (select r.id from journal_entry r where r.reversal_of = e.id) as reversed_by,
                      e.correlation_id, e.created_by, e.posted_at
               from journal_entry e where e.org_id = :org and e.id = :id""",
        ).param("org", orgId).param("id", id).query { rs, _ ->
            StoredEntry(
                rs.getObject(1, UUID::class.java), rs.getObject(2, UUID::class.java), rs.getObject(3, LocalDate::class.java),
                rs.getString(4), rs.getString(5), rs.getObject(6, UUID::class.java), rs.getObject(7, UUID::class.java),
                rs.getObject(8, UUID::class.java), rs.getString(9), rs.getString(10), rs.getObject(11, OffsetDateTime::class.java), emptyList(),
            )
        }.optional().orElse(null) ?: return null
        return header.copy(lines = linesOf(listOf(id))[id].orEmpty())
    }

    fun linesOf(entryIds: List<UUID>): Map<UUID, List<StoredLine>> {
        if (entryIds.isEmpty()) return emptyMap()
        return jdbc.sql(
            """select l.entry_id, l.account_code, a.name, l.side, l.amount, l.customer_id
               from journal_line l join account a on a.code = l.account_code
               where l.entry_id in (:ids) order by l.entry_id, l.side desc, l.id""",
        ).param("ids", entryIds).query { rs, _ ->
            rs.getObject(1, UUID::class.java) to StoredLine(rs.getString(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5), rs.getObject(6, UUID::class.java))
        }.list().groupBy({ it.first }, { it.second })
    }

    fun listEntries(orgId: UUID, from: LocalDate?, to: LocalDate?, sourceType: String?, orderBy: String, limit: Int, offset: Long): Pair<List<StoredEntry>, Long> {
        val where = StringBuilder("e.org_id = :org")
        if (from != null) where.append(" and e.entry_date >= :from")
        if (to != null) where.append(" and e.entry_date <= :to")
        if (sourceType != null) where.append(" and e.source_type = :type")
        val params = buildMap<String, Any> {
            put("org", orgId)
            if (from != null) put("from", from)
            if (to != null) put("to", to)
            if (sourceType != null) put("type", sourceType)
        }
        val total = jdbc.sql("select count(*) from journal_entry e where $where").params(params).query(Long::class.java).single()
        val entries = jdbc.sql(
            """select e.id, e.org_id, e.entry_date, e.description, e.source_type, e.source_id, e.reversal_of, e.correlation_id, e.created_by, e.posted_at
               from journal_entry e where $where order by $orderBy, e.id limit :limit offset :offset""",
        ).params(params).param("limit", limit).param("offset", offset).query { rs, _ ->
            StoredEntry(
                rs.getObject(1, UUID::class.java), rs.getObject(2, UUID::class.java), rs.getObject(3, LocalDate::class.java),
                rs.getString(4), rs.getString(5), rs.getObject(6, UUID::class.java), rs.getObject(7, UUID::class.java), null,
                rs.getString(8), rs.getString(9), rs.getObject(10, OffsetDateTime::class.java), emptyList(),
            )
        }.list()
        val lines = linesOf(entries.map { it.id })
        return entries.map { it.copy(lines = lines[it.id].orEmpty()) } to total
    }

    fun trialBalance(orgId: UUID, asOf: LocalDate): List<TrialBalanceLine> =
        jdbc.sql(
            """select a.code, a.name, a.type,
                      coalesce(sum(l.amount) filter (where l.side = 'D'), 0) as debits,
                      coalesce(sum(l.amount) filter (where l.side = 'C'), 0) as credits
               from account a
               left join journal_line l on l.account_code = a.code and l.org_id = :org and l.entry_date <= :asOf
               group by a.code, a.name, a.type order by a.code""",
        ).param("org", orgId).param("asOf", asOf).query { rs, _ ->
            TrialBalanceLine(rs.getString(1), rs.getString(2), rs.getString(3), rs.getBigDecimal(4), rs.getBigDecimal(5))
        }.list()

    fun accountBalance(orgId: UUID, account: String, asOf: LocalDate): BigDecimal =
        jdbc.sql(
            """select coalesce(sum(case when side = 'D' then amount else -amount end), 0)
               from journal_line where org_id = :org and account_code = :acc and entry_date <= :asOf""",
        ).param("org", orgId).param("acc", account).param("asOf", asOf).query(BigDecimal::class.java).single()

    fun toRows(lines: List<TrialBalanceLine>) = lines.map { TrialBalanceRow(it.code, it.debits, it.credits) }
}
