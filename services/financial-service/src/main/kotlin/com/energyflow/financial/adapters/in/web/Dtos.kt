package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.adapters.out.persistence.InvoiceEntity
import com.energyflow.financial.adapters.out.persistence.PaymentChargeEntity
import com.energyflow.financial.adapters.out.persistence.StoredEntry
import com.energyflow.financial.application.CreditExposure
import com.energyflow.financial.application.InvoiceRow
import com.energyflow.financial.domain.Money
import java.math.BigDecimal

const val MONEY_PATTERN = "^\\d{1,16}(\\.\\d{1,2})?$"
const val ENERGY_PATTERN = "^\\d{1,11}(\\.\\d{1,3})?$"
const val COMPETENCE_PATTERN = "^\\d{4}-(0[1-9]|1[0-2])$"

fun m(v: BigDecimal?): String? = v?.let { Money.format(it) }
fun mm(v: BigDecimal): String = Money.format(v)

data class InvoiceDto(
    val id: String, val number: String, val kind: String, val contractId: String?, val customerId: String, val customerName: String?,
    val competence: String?, val issueDate: String, val dueDate: String, val amount: String, val paidAmount: String, val outstanding: String,
    val status: String, val source: String, val installmentPlanId: String?, val installmentNumber: Int?, val version: Long,
) {
    companion object {
        fun of(r: InvoiceRow) = InvoiceDto(
            r.id.toString(), r.number, r.kind, r.contractId?.toString(), r.customerId.toString(), r.customerName, r.competence,
            r.issueDate.toString(), r.dueDate.toString(), mm(r.amount), mm(r.paidAmount), mm(r.outstanding), r.status, r.source,
            r.installmentPlanId?.toString(), r.installmentNumber, r.version,
        )

        fun of(e: InvoiceEntity) = InvoiceDto(
            e.id.toString(), e.number, e.kind.name, e.contractId?.toString(), e.customerId.toString(), null, e.competence,
            e.issueDate.toString(), e.dueDate.toString(), mm(e.amount), mm(e.paidAmount),
            mm(if (e.status.isReceivable) e.outstanding else Money.ZERO), e.status.name, e.source, e.installmentPlanId?.toString(), e.installmentNumber, e.version ?: 0,
        )
    }
}

data class ChargeDto(
    val id: String, val invoiceId: String, val amount: String, val method: String, val status: String, val providerReference: String,
    val paymentCode: String, val expiresAt: String, val failureReason: String?,
) {
    companion object {
        fun of(c: PaymentChargeEntity) = ChargeDto(
            c.id.toString(), c.invoiceId.toString(), mm(c.amount), c.method.name, c.status.name, c.providerReference, c.paymentCode,
            c.expiresAt.toString(), c.failureReason,
        )
    }
}

data class JournalLineDto(val account: String, val accountName: String, val side: String, val amount: String, val customerId: String?)

data class JournalEntryDto(
    val id: String, val entryDate: String, val description: String, val sourceType: String, val sourceId: String, val reversalOf: String?,
    val reversedBy: String?, val correlationId: String?, val createdBy: String, val postedAt: String, val totalDebits: String,
    val totalCredits: String, val lines: List<JournalLineDto>,
) {
    companion object {
        fun of(e: StoredEntry) = JournalEntryDto(
            e.id.toString(), e.entryDate.toString(), e.description, e.sourceType, e.sourceId.toString(), e.reversalOf?.toString(),
            e.reversedBy?.toString(), e.correlationId, e.createdBy, e.postedAt.toInstant().toString(),
            mm(e.lines.filter { it.side == "D" }.fold(BigDecimal.ZERO) { a, l -> a + l.amount }),
            mm(e.lines.filter { it.side == "C" }.fold(BigDecimal.ZERO) { a, l -> a + l.amount }),
            e.lines.map { JournalLineDto(it.accountCode, it.accountName, it.side, mm(it.amount), it.customerId?.toString()) },
        )
    }
}

data class CreditExposureDto(
    val customerId: String, val customerName: String, val cnpj: String, val riskRating: String?, val creditLimit: String,
    val outstanding: String, val overdue: String, val scheduledNext3Months: String, val exposure: String, val availableLimit: String,
    val utilizationPct: String?,
) {
    companion object {
        fun of(c: CreditExposure) = CreditExposureDto(
            c.customerId.toString(), c.customerName, c.cnpj, c.riskRating, mm(c.creditLimit), mm(c.outstanding), mm(c.overdue),
            mm(c.scheduledNext3Months), mm(c.exposure), mm(c.availableLimit), c.utilizationPct?.toPlainString(),
        )
    }
}
