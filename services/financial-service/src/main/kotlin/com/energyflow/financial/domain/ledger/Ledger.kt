package com.energyflow.financial.domain.ledger

import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.money
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

enum class Side { D, C;

    fun opposite(): Side = if (this == D) C else D
}

object Accounts {
    const val BANK = "1.1.01"
    const val ACCOUNTS_RECEIVABLE = "1.1.02"
    const val CCEE_RECEIVABLE = "1.1.03"
    const val SUPPLIERS_PAYABLE = "2.1.01"
    const val CCEE_PAYABLE = "2.1.02"
    const val ENERGY_REVENUE = "3.1.01"
    const val FINANCIAL_REVENUE = "3.2.01"
    const val ENERGY_COST = "4.1.01"
    const val SETTLEMENT_COST = "4.1.02"
    const val BANK_FEES = "4.2.01"

    val ALL: Set<String> = setOf(
        BANK, ACCOUNTS_RECEIVABLE, CCEE_RECEIVABLE, SUPPLIERS_PAYABLE, CCEE_PAYABLE,
        ENERGY_REVENUE, FINANCIAL_REVENUE, ENERGY_COST, SETTLEMENT_COST, BANK_FEES,
    )
}

enum class SourceType {
    INVOICE_ISSUED, PAYMENT_RECEIVED, BANK_FEE, LATE_FEE, SUPPLIER_BILL, SUPPLIER_PAYMENT,
    SETTLEMENT_ACCRUAL, SETTLEMENT_CASH, MANUAL, REVERSAL,
}

data class JournalLine(
    val account: String,
    val side: Side,
    val amount: BigDecimal,
    val customerId: UUID? = null,
) {
    init {
        if (account !in Accounts.ALL) throw BusinessRuleException("unknown-account", "unknown account $account")
        if (amount.signum() <= 0) throw BusinessRuleException("invalid-line-amount", "line amount must be positive, got $amount")
        if (amount.stripTrailingZeros().scale() > Money.SCALE) {
            throw BusinessRuleException("invalid-line-amount", "line amount must have at most 2 decimals, got $amount")
        }
    }

    val normalizedAmount: BigDecimal get() = amount.money()
}

class JournalEntry private constructor(
    val id: UUID,
    val orgId: UUID,
    val entryDate: LocalDate,
    val description: String,
    val sourceType: SourceType,
    val sourceId: UUID,
    val lines: List<JournalLine>,
    val reversalOf: UUID?,
) {
    val totalDebits: BigDecimal get() = lines.filter { it.side == Side.D }.fold(Money.ZERO) { a, l -> a + l.normalizedAmount }
    val totalCredits: BigDecimal get() = lines.filter { it.side == Side.C }.fold(Money.ZERO) { a, l -> a + l.normalizedAmount }

    fun reverse(entryDate: LocalDate, reason: String): JournalEntry {
        if (reversalOf != null) throw BusinessRuleException("reversal-of-reversal", "a reversal entry cannot itself be reversed")
        return create(
            orgId = orgId,
            entryDate = entryDate,
            description = "Estorno de lançamento $id: $reason",
            sourceType = SourceType.REVERSAL,
            sourceId = id,
            lines = lines.map { it.copy(side = it.side.opposite()) },
            reversalOf = id,
        )
    }

    companion object {
        fun deterministicId(orgId: UUID, sourceType: SourceType, sourceId: UUID): UUID =
            UUID.nameUUIDFromBytes("$orgId|$sourceType|$sourceId".toByteArray())

        /** Rebuilds a persisted entry (keeping its id) and re-validates its invariants. */
        fun restore(id: UUID, orgId: UUID, entryDate: LocalDate, description: String, sourceType: SourceType, sourceId: UUID, lines: List<JournalLine>, reversalOf: UUID?): JournalEntry {
            val validated = create(orgId, entryDate, description, sourceType, sourceId, lines, reversalOf)
            return JournalEntry(id, orgId, entryDate, description, sourceType, sourceId, validated.lines, reversalOf)
        }

        fun create(
            orgId: UUID,
            entryDate: LocalDate,
            description: String,
            sourceType: SourceType,
            sourceId: UUID,
            lines: List<JournalLine>,
            reversalOf: UUID? = null,
        ): JournalEntry {
            if (lines.size < 2) throw BusinessRuleException("entry-needs-two-lines", "a journal entry needs at least two lines")
            val debits = lines.filter { it.side == Side.D }.fold(Money.ZERO) { a, l -> a + l.normalizedAmount }
            val credits = lines.filter { it.side == Side.C }.fold(Money.ZERO) { a, l -> a + l.normalizedAmount }
            if (debits.compareTo(credits) != 0) {
                throw BusinessRuleException("unbalanced-entry", "journal entry is unbalanced: debits $debits credits $credits")
            }
            if (description.isBlank()) throw BusinessRuleException("entry-needs-description", "description is required")
            return JournalEntry(
                id = deterministicId(orgId, sourceType, sourceId),
                orgId = orgId,
                entryDate = entryDate,
                description = description,
                sourceType = sourceType,
                sourceId = sourceId,
                lines = lines.map { it.copy(amount = it.normalizedAmount) },
                reversalOf = reversalOf,
            )
        }
    }
}

object Postings {
    private fun pair(debit: String, credit: String, amount: BigDecimal, customerId: UUID? = null) =
        listOf(JournalLine(debit, Side.D, amount, customerId), JournalLine(credit, Side.C, amount, customerId))

    fun invoiceIssued(orgId: UUID, invoiceId: UUID, number: String, customerId: UUID, amount: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Emissão da fatura $number", SourceType.INVOICE_ISSUED, invoiceId,
            pair(Accounts.ACCOUNTS_RECEIVABLE, Accounts.ENERGY_REVENUE, amount, customerId))

    fun paymentReceived(orgId: UUID, paymentId: UUID, invoiceNumber: String, customerId: UUID, amount: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Recebimento da fatura $invoiceNumber", SourceType.PAYMENT_RECEIVED, paymentId,
            pair(Accounts.BANK, Accounts.ACCOUNTS_RECEIVABLE, amount, customerId))

    fun bankFee(orgId: UUID, paymentId: UUID, invoiceNumber: String, fee: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Tarifa bancária do recebimento da fatura $invoiceNumber", SourceType.BANK_FEE, paymentId,
            pair(Accounts.BANK_FEES, Accounts.BANK, fee))

    fun lateFee(orgId: UUID, sourceId: UUID, reference: String, customerId: UUID, amount: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Multa e juros por atraso – $reference", SourceType.LATE_FEE, sourceId,
            pair(Accounts.ACCOUNTS_RECEIVABLE, Accounts.FINANCIAL_REVENUE, amount, customerId))

    fun supplierBill(orgId: UUID, billId: UUID, competence: String, amount: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Fatura de fornecedor de energia – competência $competence", SourceType.SUPPLIER_BILL, billId,
            pair(Accounts.ENERGY_COST, Accounts.SUPPLIERS_PAYABLE, amount))

    fun supplierPayment(orgId: UUID, paymentId: UUID, competence: String, amount: BigDecimal, date: LocalDate) =
        JournalEntry.create(orgId, date, "Pagamento a fornecedor de energia – competência $competence", SourceType.SUPPLIER_PAYMENT, paymentId,
            pair(Accounts.SUPPLIERS_PAYABLE, Accounts.BANK, amount))

    /** Signed amount: negative = short position (DEBIT, cost), positive = long position (CREDIT). */
    fun settlementAccrual(orgId: UUID, settlementId: UUID, competence: String, submarket: String, signedAmount: BigDecimal, date: LocalDate): JournalEntry {
        val amount = signedAmount.abs()
        val lines = if (signedAmount.signum() < 0) pair(Accounts.SETTLEMENT_COST, Accounts.CCEE_PAYABLE, amount)
        else pair(Accounts.CCEE_RECEIVABLE, Accounts.SETTLEMENT_COST, amount)
        return JournalEntry.create(orgId, date, "Liquidação CCEE (simulada) $competence/$submarket – apuração", SourceType.SETTLEMENT_ACCRUAL, settlementId, lines)
    }

    fun settlementCash(orgId: UUID, settlementId: UUID, competence: String, submarket: String, signedAmount: BigDecimal, date: LocalDate): JournalEntry {
        val amount = signedAmount.abs()
        val lines = if (signedAmount.signum() < 0) pair(Accounts.CCEE_PAYABLE, Accounts.BANK, amount)
        else pair(Accounts.BANK, Accounts.CCEE_RECEIVABLE, amount)
        return JournalEntry.create(orgId, date, "Liquidação CCEE (simulada) $competence/$submarket – liquidação financeira", SourceType.SETTLEMENT_CASH, settlementId, lines)
    }
}

data class TrialBalanceRow(val account: String, val debits: BigDecimal, val credits: BigDecimal) {
    val balance: BigDecimal get() = debits - credits
}

object TrialBalance {
    fun isBalanced(rows: List<TrialBalanceRow>): Boolean =
        rows.fold(Money.ZERO) { a, r -> a + r.debits }.compareTo(rows.fold(Money.ZERO) { a, r -> a + r.credits }) == 0
}
