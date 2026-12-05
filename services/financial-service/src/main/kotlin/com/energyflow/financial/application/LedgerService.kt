package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.adapters.out.persistence.StoredEntry
import com.energyflow.financial.adapters.out.persistence.TrialBalanceLine
import com.energyflow.financial.domain.ConflictException
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.ledger.JournalEntry
import com.energyflow.financial.domain.ledger.JournalLine
import com.energyflow.financial.domain.ledger.Side
import com.energyflow.financial.domain.ledger.SourceType
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.math.BigDecimal
import java.time.Clock
import java.time.LocalDate
import java.util.UUID

data class ManualLine(val account: String, val side: Side, val amount: BigDecimal)

data class TrialBalanceView(val asOf: LocalDate, val lines: List<TrialBalanceLine>, val totalDebits: BigDecimal, val totalCredits: BigDecimal) {
    val balanced: Boolean get() = totalDebits.compareTo(totalCredits) == 0
}

@Service
class LedgerService(private val ledger: LedgerRepository, private val audit: AuditService, private val clock: Clock) {

    @Transactional
    fun postManual(caller: Caller, entryDate: LocalDate?, description: String, lines: List<ManualLine>): StoredEntry {
        val entry = JournalEntry.create(
            orgId = caller.orgId, entryDate = entryDate ?: LocalDate.now(clock), description = description,
            sourceType = SourceType.MANUAL, sourceId = UUID.randomUUID(), lines = lines.map { JournalLine(it.account, it.side, it.amount) },
        )
        ledger.post(entry, caller.userId)
        audit.record(caller.orgId, caller.userId, "JOURNAL_ENTRY_POSTED", "journal_entry", entry.id, null,
            mapOf("description" to description, "debits" to entry.totalDebits.toPlainString()))
        return ledger.findEntry(caller.orgId, entry.id)!!
    }

    @Transactional
    fun reverse(caller: Caller, entryId: UUID, reason: String): StoredEntry {
        val original = ledger.findEntry(caller.orgId, entryId) ?: throw NotFoundException("journal entry", entryId)
        if (original.reversedBy != null) throw ConflictException("already-reversed", "entry $entryId was already reversed by ${original.reversedBy}")
        val domainEntry = JournalEntry.restore(
            id = original.id,
            orgId = original.orgId, entryDate = original.entryDate, description = original.description,
            sourceType = SourceType.valueOf(original.sourceType), sourceId = original.sourceId,
            lines = original.lines.map { JournalLine(it.accountCode, Side.valueOf(it.side), it.amount, it.customerId) },
            reversalOf = original.reversalOf,
        )
        val reversal = domainEntry.reverse(LocalDate.now(clock), reason)
        if (!ledger.post(reversal, caller.userId)) throw ConflictException("already-reversed", "entry $entryId was already reversed")
        audit.record(caller.orgId, caller.userId, "JOURNAL_ENTRY_REVERSED", "journal_entry", entryId, null,
            mapOf("reversalId" to reversal.id), mapOf("reason" to reason))
        return ledger.findEntry(caller.orgId, reversal.id)!!
    }

    fun get(orgId: UUID, id: UUID): StoredEntry = ledger.findEntry(orgId, id) ?: throw NotFoundException("journal entry", id)

    fun trialBalance(orgId: UUID, asOf: LocalDate): TrialBalanceView {
        val lines = ledger.trialBalance(orgId, asOf)
        return TrialBalanceView(asOf, lines, lines.fold(BigDecimal.ZERO) { a, l -> a + l.debits }, lines.fold(BigDecimal.ZERO) { a, l -> a + l.credits })
    }
}
