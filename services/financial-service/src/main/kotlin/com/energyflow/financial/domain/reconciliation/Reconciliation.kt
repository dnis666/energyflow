package com.energyflow.financial.domain.reconciliation

import java.math.BigDecimal
import java.util.UUID

enum class ReconciliationResult { MATCHED, MISSING_IN_LEDGER, MISSING_AT_PROVIDER, AMOUNT_MISMATCH }

data class LedgerPayment(val paymentId: UUID, val providerReference: String, val amount: BigDecimal)

data class StatementLine(val providerReference: String, val amount: BigDecimal)

data class ReconciliationItem(
    val result: ReconciliationResult,
    val providerReference: String,
    val paymentId: UUID?,
    val ledgerAmount: BigDecimal?,
    val providerAmount: BigDecimal?,
)

object Reconciler {
    /**
     * Matches by provider reference. Duplicate statement lines for one reference are summed before comparison.
     */
    fun reconcile(payments: List<LedgerPayment>, lines: List<StatementLine>): List<ReconciliationItem> {
        val provider = lines.groupBy { it.providerReference }.mapValues { (_, v) -> v.fold(BigDecimal.ZERO) { a, l -> a + l.amount } }
        val ledger = payments.associateBy { it.providerReference }
        val items = mutableListOf<ReconciliationItem>()
        for (p in payments) {
            val providerAmount = provider[p.providerReference]
            items += when {
                providerAmount == null -> ReconciliationItem(ReconciliationResult.MISSING_AT_PROVIDER, p.providerReference, p.paymentId, p.amount, null)
                providerAmount.compareTo(p.amount) == 0 -> ReconciliationItem(ReconciliationResult.MATCHED, p.providerReference, p.paymentId, p.amount, providerAmount)
                else -> ReconciliationItem(ReconciliationResult.AMOUNT_MISMATCH, p.providerReference, p.paymentId, p.amount, providerAmount)
            }
        }
        for ((ref, amount) in provider) {
            if (ref !in ledger) items += ReconciliationItem(ReconciliationResult.MISSING_IN_LEDGER, ref, null, null, amount)
        }
        return items
    }
}
