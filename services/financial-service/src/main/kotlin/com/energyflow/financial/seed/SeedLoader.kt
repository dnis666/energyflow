package com.energyflow.financial.seed

import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.application.AuditService
import com.energyflow.financial.application.DocumentNumbers
import com.energyflow.financial.application.SystemActors
import com.energyflow.financial.application.req
import com.energyflow.financial.application.str
import com.energyflow.financial.domain.Competence
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.billing.BillingCalendar
import com.energyflow.financial.domain.billing.EnergyInvoiceCalculator
import com.energyflow.financial.domain.ledger.JournalEntry
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.ledger.SourceType
import com.energyflow.financial.domain.receivables.LateFeeCalculator
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Component
import org.springframework.transaction.support.TransactionTemplate
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Date
import java.sql.Timestamp
import java.sql.Types
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.util.UUID

data class SeedReport(val counts: Map<String, Int>, val journalEntriesPosted: Map<String, Int>, val elapsedMs: Long)

/**
 * Idempotent loader for the synthetic dataset produced by scripts/seed/generate.mjs. Rows keep the seed ids and are
 * inserted with ON CONFLICT DO NOTHING; journal entries use deterministic ids keyed by (org, source type, source id)
 * and are only posted when missing, so re-running the loader never duplicates accounting.
 */
@Component
class SeedLoader(
    private val jdbc: JdbcTemplate,
    private val ledger: LedgerRepository,
    private val numbers: DocumentNumbers,
    private val audit: AuditService,
    private val mapper: JsonMapper,
    private val tx: TransactionTemplate,
    private val clock: Clock,
) {
    private val log = LoggerFactory.getLogger(SeedLoader::class.java)
    private val zone get() = clock.zone

    private class Contract(
        val id: UUID, val orgId: UUID, val type: String, val counterpartyId: UUID, val status: String, val start: LocalDate, val end: LocalDate,
        val volume: BigDecimal, val price: BigDecimal, val billingDay: Int, val termDays: Int,
    )

    private class LateFeeNote(val id: UUID, val orgId: UUID, val invoiceId: UUID, val invoiceNumber: String, val customerId: UUID, val contractId: UUID?, val paymentId: UUID, val paidDate: LocalDate, val fee: BigDecimal)

    private fun read(dir: Path, name: String): List<JsonNode> {
        val file = dir.resolve("$name.json")
        require(Files.exists(file)) { "seed file not found: $file" }
        return Files.newInputStream(file).use { mapper.readTree(it) }.toList()
    }

    private fun uuid(n: JsonNode, f: String): UUID = UUID.fromString(n.req(f))
    private fun uuidOrNull(n: JsonNode, f: String): UUID? = n.str(f)?.let { UUID.fromString(it) }
    private fun dec(n: JsonNode, f: String): BigDecimal = BigDecimal(n.req(f))
    private fun date(n: JsonNode, f: String): LocalDate = LocalDate.parse(n.req(f))
    private fun instant(n: JsonNode, f: String): Instant = Instant.parse(n.req(f))
    private fun localDate(i: Instant): LocalDate = i.atZone(zone).toLocalDate()

    fun load(dir: Path): SeedReport {
        val started = System.currentTimeMillis()
        log.info("loading seed from {}", dir.toAbsolutePath())
        val manifest = Files.newInputStream(dir.resolve("manifest.json")).use { mapper.readTree(it) }
        val referenceDate = LocalDate.parse(manifest.req("referenceDate"))
        val today = LocalDate.now(clock)
        val counts = linkedMapOf<String, Int>()

        val customers = read(dir, "customers")
        val suppliers = read(dir, "suppliers")
        val contractsJson = read(dir, "contracts").filter { it.req("status") !in setOf("DRAFT", "PENDING_APPROVAL") }
        val schedule = read(dir, "billingSchedule")
        val invoices = read(dir, "invoices")
        val items = read(dir, "invoiceItems")
        val payments = read(dir, "payments")
        val attempts = read(dir, "paymentAttempts")
        val bills = read(dir, "supplierBills")
        val supplierPayments = read(dir, "supplierPayments")
        val settlements = read(dir, "settlements")

        val contracts = contractsJson.map {
            Contract(
                uuid(it, "id"), uuid(it, "orgId"), it.req("type"), uuidOrNull(it, "customerId") ?: uuid(it, "supplierId"), it.req("status"),
                date(it, "startDate"), date(it, "endDate"), dec(it, "monthlyVolumeMwh"), dec(it, "priceBrlMwh"), it.req("billingDay").toInt(), it.req("paymentTermDays").toInt(),
            )
        }.associateBy { it.id }

        tx.executeWithoutResult {
            counts["customers"] = batch(
                """insert into customer_account (id, org_id, legal_name, cnpj, credit_limit, risk_rating, status) values (?, ?, ?, ?, ?, ?, ?)
                   on conflict (id) do update set legal_name = excluded.legal_name, cnpj = excluded.cnpj, credit_limit = excluded.credit_limit,
                   risk_rating = excluded.risk_rating, status = excluded.status, updated_at = now()""", customers,
            ) { ps, c ->
                ps.setObject(1, uuid(c, "id")); ps.setObject(2, uuid(c, "orgId")); ps.setString(3, c.req("legalName")); ps.setString(4, c.req("cnpj"))
                ps.setBigDecimal(5, dec(c, "creditLimitBrl")); ps.setString(6, c.str("riskRating")); ps.setString(7, c.req("status"))
            }
            counts["suppliers"] = batch("insert into supplier (id, org_id, name, cnpj) values (?, ?, ?, ?) on conflict (id) do nothing", suppliers) { ps, s ->
                ps.setObject(1, uuid(s, "id")); ps.setObject(2, uuid(s, "orgId")); ps.setString(3, s.req("name")); ps.setString(4, s.req("cnpj"))
            }
            counts["contracts"] = batch(
                """insert into contract_terms (id, org_id, code, type, counterparty_id, counterparty_name, submarket, start_date, end_date, monthly_volume_mwh,
                       price_brl_mwh, flexibility_pct, billing_day, payment_term_days, status, terminated_at)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing""", contractsJson,
            ) { ps, c ->
                ps.setObject(1, uuid(c, "id")); ps.setObject(2, uuid(c, "orgId")); ps.setString(3, c.req("code")); ps.setString(4, c.req("type"))
                ps.setObject(5, uuidOrNull(c, "customerId") ?: uuid(c, "supplierId")); ps.setString(6, c.req("counterpartyName")); ps.setString(7, c.req("submarket"))
                ps.setDate(8, Date.valueOf(date(c, "startDate"))); ps.setDate(9, Date.valueOf(date(c, "endDate"))); ps.setBigDecimal(10, dec(c, "monthlyVolumeMwh"))
                ps.setBigDecimal(11, dec(c, "priceBrlMwh")); ps.setBigDecimal(12, dec(c, "flexibilityPct")); ps.setInt(13, c.req("billingDay").toInt())
                ps.setInt(14, c.req("paymentTermDays").toInt()); ps.setString(15, c.req("status"))
                ps.setTimestamp(16, c.str("terminatedAt")?.let { Timestamp.from(Instant.parse(it)) })
            }
            counts["billingSchedule"] = batch(
                """insert into billing_schedule (id, org_id, contract_id, customer_id, competence, planned_issue_date, planned_due_date, expected_amount, status, invoice_id)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (contract_id, competence) do nothing""",
                schedule.filter { contracts.containsKey(uuid(it, "contractId")) },
            ) { ps, s ->
                val c = contracts.getValue(uuid(s, "contractId"))
                val issue = date(s, "plannedIssueDate")
                ps.setObject(1, uuid(s, "id")); ps.setObject(2, uuid(s, "orgId")); ps.setObject(3, c.id); ps.setObject(4, c.counterpartyId)
                ps.setString(5, s.req("competence")); ps.setDate(6, Date.valueOf(issue)); ps.setDate(7, Date.valueOf(issue.plusDays(c.termDays.toLong())))
                ps.setBigDecimal(8, EnergyInvoiceCalculator.amount(c.volume, c.price)); ps.setString(9, s.req("status")); ps.setObject(10, uuidOrNull(s, "invoiceId"), Types.OTHER)
            }
            // Remaining term of active contracts, with the same rule the contract.activated consumer applies.
            val firstOpen = YearMonth.from(referenceDate).minusMonths(1)
            val futureSale = mutableListOf<Array<Any?>>()
            val futurePayable = mutableListOf<Array<Any?>>()
            for (c in contracts.values.filter { it.status == "ACTIVE" }) {
                val expected = EnergyInvoiceCalculator.amount(c.volume, c.price)
                for (slot in BillingCalendar.slots(c.start, c.end, c.billingDay, c.termDays).filter { !it.competence.isBefore(firstOpen) }) {
                    val id = UUID.nameUUIDFromBytes("schedule|${c.id}|${slot.competence}".toByteArray())
                    if (c.type == "SALE") futureSale += arrayOf(id, c.orgId, c.id, c.counterpartyId, Competence.format(slot.competence), Date.valueOf(slot.plannedIssueDate), Date.valueOf(slot.plannedDueDate), expected)
                    else futurePayable += arrayOf(id, c.orgId, c.id, c.counterpartyId, Competence.format(slot.competence), Date.valueOf(slot.plannedDueDate), expected)
                }
            }
            counts["billingScheduleProjected"] = jdbc.batchUpdate(
                """insert into billing_schedule (id, org_id, contract_id, customer_id, competence, planned_issue_date, planned_due_date, expected_amount, status)
                   values (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING') on conflict (contract_id, competence) do nothing""", futureSale,
            ).size
            counts["payableScheduleProjected"] = jdbc.batchUpdate(
                """insert into payable_schedule (id, org_id, contract_id, supplier_id, competence, planned_due_date, expected_amount, status)
                   values (?, ?, ?, ?, ?, ?, ?, 'PENDING') on conflict (contract_id, competence) do nothing""", futurePayable,
            ).size

            counts["invoices"] = batch(
                """insert into invoice (id, org_id, number, kind, contract_id, customer_id, competence, issue_date, due_date, amount, paid_amount, status, source)
                   values (?, ?, ?, 'ENERGY', ?, ?, ?, ?, ?, ?, ?, ?, 'SEED') on conflict (id) do nothing""", invoices,
            ) { ps, i ->
                ps.setObject(1, uuid(i, "id")); ps.setObject(2, uuid(i, "orgId")); ps.setString(3, i.req("number")); ps.setObject(4, uuid(i, "contractId"))
                ps.setObject(5, uuid(i, "customerId")); ps.setString(6, i.req("competence")); ps.setDate(7, Date.valueOf(date(i, "issueDate")))
                ps.setDate(8, Date.valueOf(date(i, "dueDate"))); ps.setBigDecimal(9, dec(i, "amount")); ps.setBigDecimal(10, dec(i, "paidAmount")); ps.setString(11, i.req("status"))
            }
            counts["invoiceItems"] = batch(
                "insert into invoice_item (id, invoice_id, description, quantity_mwh, unit_price_brl_mwh, amount) values (?, ?, ?, ?, ?, ?) on conflict (id) do nothing", items,
            ) { ps, it ->
                ps.setObject(1, uuid(it, "id")); ps.setObject(2, uuid(it, "invoiceId")); ps.setString(3, it.req("description"))
                ps.setBigDecimal(4, dec(it, "quantityMwh")); ps.setBigDecimal(5, dec(it, "unitPriceBrlMwh")); ps.setBigDecimal(6, dec(it, "amount"))
            }
            counts["payments"] = batch(
                """insert into payment (id, org_id, invoice_id, customer_id, amount, fee_amount, method, paid_at, provider_reference, status, reconciled)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?) on conflict (id) do nothing""", payments,
            ) { ps, p ->
                ps.setObject(1, uuid(p, "id")); ps.setObject(2, uuid(p, "orgId")); ps.setObject(3, uuid(p, "invoiceId")); ps.setObject(4, uuid(p, "customerId"))
                ps.setBigDecimal(5, dec(p, "amount")); ps.setBigDecimal(6, dec(p, "feeAmount")); ps.setString(7, p.req("method"))
                ps.setTimestamp(8, Timestamp.from(instant(p, "paidAt"))); ps.setString(9, p.req("providerReference")); ps.setBoolean(10, p.req("reconciled").toBoolean())
            }
            counts["paymentAttempts"] = batch(
                """insert into payment_attempt (id, org_id, invoice_id, amount, method, attempted_at, status, failure_reason, provider_reference)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing""", attempts,
            ) { ps, a ->
                ps.setObject(1, uuid(a, "id")); ps.setObject(2, uuid(a, "orgId")); ps.setObject(3, uuid(a, "invoiceId")); ps.setBigDecimal(4, dec(a, "amount"))
                ps.setString(5, a.req("method")); ps.setTimestamp(6, Timestamp.from(instant(a, "attemptedAt"))); ps.setString(7, a.req("status"))
                ps.setString(8, a.str("failureReason")); ps.setString(9, a.str("providerReference"))
            }
            counts["supplierBills"] = batch(
                """insert into supplier_bill (id, org_id, contract_id, supplier_id, competence, issue_date, due_date, volume_mwh, amount, paid_amount, status)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing""", bills,
            ) { ps, b ->
                val amount = dec(b, "amount")
                ps.setObject(1, uuid(b, "id")); ps.setObject(2, uuid(b, "orgId")); ps.setObject(3, uuid(b, "contractId")); ps.setObject(4, uuid(b, "supplierId"))
                ps.setString(5, b.req("competence")); ps.setDate(6, Date.valueOf(date(b, "issueDate"))); ps.setDate(7, Date.valueOf(date(b, "dueDate")))
                ps.setBigDecimal(8, dec(b, "volumeMwh")); ps.setBigDecimal(9, amount); ps.setBigDecimal(10, if (b.req("status") == "PAID") amount else Money.ZERO); ps.setString(11, b.req("status"))
            }
            counts["supplierPayments"] = batch(
                "insert into supplier_payment (id, org_id, bill_id, amount, paid_at, method) values (?, ?, ?, ?, ?, ?) on conflict (id) do nothing", supplierPayments,
            ) { ps, p ->
                ps.setObject(1, uuid(p, "id")); ps.setObject(2, uuid(p, "orgId")); ps.setObject(3, uuid(p, "billId")); ps.setBigDecimal(4, dec(p, "amount"))
                ps.setTimestamp(5, Timestamp.from(instant(p, "paidAt"))); ps.setString(6, p.req("method"))
            }
            counts["settlements"] = batch(
                """insert into settlement (id, org_id, competence, submarket, purchased_mwh, sold_mwh, net_position_mwh, pld_brl_mwh, amount, direction, settled_at, simulated)
                   values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, true) on conflict (id) do nothing""", settlements,
            ) { ps, s ->
                ps.setObject(1, uuid(s, "id")); ps.setObject(2, uuid(s, "orgId")); ps.setString(3, s.req("competence")); ps.setString(4, s.req("submarket"))
                ps.setBigDecimal(5, dec(s, "purchasedMwh")); ps.setBigDecimal(6, dec(s, "soldMwh")); ps.setBigDecimal(7, dec(s, "netPositionMwh"))
                ps.setBigDecimal(8, dec(s, "pldBrlMwh")); ps.setBigDecimal(9, dec(s, "amount")); ps.setString(10, s.req("direction"))
                ps.setTimestamp(11, Timestamp.from(instant(s, "settledAt")))
            }
        }

        // Late payments generate a debit note (nota de débito) for the fine + interest, kept as an open receivable.
        val invoiceById = invoices.associateBy { uuid(it, "id") }
        val lateNotes = payments.mapNotNull { p ->
            val inv = invoiceById[uuid(p, "invoiceId")] ?: return@mapNotNull null
            val paidDate = localDate(instant(p, "paidAt"))
            val fee = LateFeeCalculator.calculate(dec(p, "amount"), date(inv, "dueDate"), paidDate).total
            if (fee.signum() <= 0) return@mapNotNull null
            val paymentId = uuid(p, "id")
            LateFeeNote(UUID.nameUUIDFromBytes("late-fee|$paymentId".toByteArray()), uuid(p, "orgId"), uuid(inv, "id"), inv.req("number"),
                uuid(inv, "customerId"), uuidOrNull(inv, "contractId"), paymentId, paidDate, fee)
        }.sortedWith(compareBy({ it.orgId }, { it.paidDate }, { it.paymentId }))
        tx.executeWithoutResult {
            val seqByOrg = mutableMapOf<UUID, Int>()
            val rows = lateNotes.map { n ->
                val seq = seqByOrg.merge(n.orgId, 1, Int::plus)!!
                val due = n.paidDate.plusDays(10)
                arrayOf<Any?>(n.id, n.orgId, "ND-%06d".format(seq), n.contractId, n.customerId, Date.valueOf(n.paidDate), Date.valueOf(due), n.fee,
                    if (due.isBefore(today)) "OVERDUE" else "OPEN", n.invoiceId)
            }
            counts["lateFeeDebitNotes"] = jdbc.batchUpdate(
                """insert into invoice (id, org_id, number, kind, contract_id, customer_id, issue_date, due_date, amount, paid_amount, status, source, origin_invoice_id)
                   values (?, ?, ?, 'LATE_FEE', ?, ?, ?, ?, ?, 0, ?, 'SEED', ?) on conflict (id) do nothing""", rows,
            ).size
            jdbc.batchUpdate(
                "insert into invoice_item (id, invoice_id, description, amount) values (?, ?, ?, ?) on conflict (id) do nothing",
                lateNotes.map { arrayOf<Any?>(UUID.nameUUIDFromBytes("late-fee-item|${it.id}".toByteArray()), it.id, "Multa 2% e juros de mora 1% a.m. pro rata die – fatura ${it.invoiceNumber}", it.fee) },
            )
            seqByOrg.forEach { (org, max) -> numbers.ensureAtLeast(org, "ND", max + 1L) }
            invoices.groupBy { uuid(it, "orgId") }.forEach { (org, list) ->
                numbers.ensureAtLeast(org, "NF", list.maxOf { it.req("number").substringAfterLast("-").toLong() } + 1)
            }
        }

        val entries = buildEntries(invoices, payments, lateNotes, bills, supplierPayments, settlements, invoiceById, today)
        val existing = ledger.existingSources(SourceType.entries.filter { it != SourceType.MANUAL && it != SourceType.REVERSAL })
        val missing = entries.filter { "${it.orgId}|${it.sourceType}|${it.sourceId}" !in existing }
        missing.chunked(5000).forEach { chunk -> tx.executeWithoutResult { ledger.postBatch(chunk, SystemActors.SEED, "seed-${manifest.req("profile")}") } }
        val posted = missing.groupingBy { it.sourceType.name }.eachCount().toSortedMap()

        tx.executeWithoutResult {
            customers.map { uuid(it, "orgId") }.distinct().forEach { org ->
                audit.record(org, SystemActors.SEED, "SEED_LOADED", "seed", manifest.req("profile"), null, null,
                    mapOf("journalEntriesPosted" to missing.count { it.orgId == org }))
            }
        }
        val report = SeedReport(counts, posted, System.currentTimeMillis() - started)
        log.info("seed loaded in {} ms: rows={} journalEntriesPosted={} (total entries in seed scope: {})", report.elapsedMs, counts, posted, entries.size)
        return report
    }

    private fun buildEntries(
        invoices: List<JsonNode>, payments: List<JsonNode>, lateNotes: List<LateFeeNote>, bills: List<JsonNode>, supplierPayments: List<JsonNode>,
        settlements: List<JsonNode>, invoiceById: Map<UUID, JsonNode>, today: LocalDate,
    ): List<JournalEntry> {
        val entries = ArrayList<JournalEntry>(payments.size * 3 + invoices.size + bills.size * 2)
        for (i in invoices) {
            if (i.req("status") == "CANCELLED") continue
            entries += Postings.invoiceIssued(uuid(i, "orgId"), uuid(i, "id"), i.req("number"), uuid(i, "customerId"), dec(i, "amount"), date(i, "issueDate"))
        }
        for (p in payments) {
            val inv = invoiceById[uuid(p, "invoiceId")] ?: continue
            val org = uuid(p, "orgId")
            val id = uuid(p, "id")
            val paidDate = localDate(instant(p, "paidAt"))
            entries += Postings.paymentReceived(org, id, inv.req("number"), uuid(p, "customerId"), dec(p, "amount"), paidDate)
            val fee = dec(p, "feeAmount")
            if (fee.signum() > 0) entries += Postings.bankFee(org, id, inv.req("number"), fee, paidDate)
        }
        for (n in lateNotes) entries += Postings.lateFee(n.orgId, n.id, "fatura ${n.invoiceNumber}", n.customerId, n.fee, n.paidDate)
        val billById = bills.associateBy { uuid(it, "id") }
        for (b in bills) entries += Postings.supplierBill(uuid(b, "orgId"), uuid(b, "id"), b.req("competence"), dec(b, "amount"), date(b, "issueDate"))
        for (p in supplierPayments) {
            val bill = billById[uuid(p, "billId")] ?: continue
            entries += Postings.supplierPayment(uuid(p, "orgId"), uuid(p, "id"), bill.req("competence"), dec(p, "amount"), localDate(instant(p, "paidAt")))
        }
        for (s in settlements) {
            val amount = dec(s, "amount")
            if (amount.signum() == 0) continue
            val org = uuid(s, "orgId")
            val id = uuid(s, "id")
            val comp = s.req("competence")
            entries += Postings.settlementAccrual(org, id, comp, s.req("submarket"), amount, Competence.parse(comp).atEndOfMonth())
            val settledDate = localDate(instant(s, "settledAt"))
            if (!settledDate.isAfter(today)) entries += Postings.settlementCash(org, id, comp, s.req("submarket"), amount, settledDate)
        }
        return entries
    }

    private fun batch(sql: String, rows: List<JsonNode>, setter: (java.sql.PreparedStatement, JsonNode) -> Unit): Int {
        jdbc.batchUpdate(sql, rows, 1000) { ps, row -> setter(ps, row) }
        return rows.size
    }
}
