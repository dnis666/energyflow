package com.energyflow.financial.adapters.out.persistence

import com.energyflow.financial.domain.payments.ChargeStatus
import com.energyflow.financial.domain.payments.PaymentMethod
import com.energyflow.financial.domain.receivables.InvoiceKind
import com.energyflow.financial.domain.receivables.InvoiceStatus
import com.energyflow.financial.domain.receivables.ReceivableRules
import jakarta.persistence.Entity
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.Id
import jakarta.persistence.Table
import jakarta.persistence.Version
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

@Entity
@Table(name = "invoice")
class InvoiceEntity(
    @Id val id: UUID,
    val orgId: UUID,
    val number: String,
    @Enumerated(EnumType.STRING) val kind: InvoiceKind,
    val contractId: UUID?,
    val customerId: UUID,
    val competence: String?,
    val issueDate: LocalDate,
    val dueDate: LocalDate,
    val amount: BigDecimal,
    var paidAmount: BigDecimal,
    @Enumerated(EnumType.STRING) var status: InvoiceStatus,
    val source: String,
    val originInvoiceId: UUID? = null,
    val installmentPlanId: UUID? = null,
    val installmentNumber: Int? = null,
    val createdAt: Instant = Instant.now(),
    var updatedAt: Instant = Instant.now(),
) {
    @Version
    var version: Long? = null

    val outstanding: BigDecimal get() = ReceivableRules.outstanding(amount, paidAmount)

    fun snapshot(): Map<String, Any?> = mapOf(
        "id" to id, "number" to number, "amount" to amount.toPlainString(), "paidAmount" to paidAmount.toPlainString(),
        "status" to status.name, "dueDate" to dueDate.toString(), "version" to version,
    )
}

interface InvoiceJpaRepository : JpaRepository<InvoiceEntity, UUID> {
    fun findByIdAndOrgId(id: UUID, orgId: UUID): InvoiceEntity?

    @Query("select i from InvoiceEntity i where i.contractId = :contractId and i.competence = :competence and i.kind = com.energyflow.financial.domain.receivables.InvoiceKind.ENERGY and i.status <> com.energyflow.financial.domain.receivables.InvoiceStatus.CANCELLED")
    fun findActiveEnergyInvoice(contractId: UUID, competence: String): InvoiceEntity?

    fun findByOrgIdAndIdIn(orgId: UUID, ids: Collection<UUID>): List<InvoiceEntity>
}

@Entity
@Table(name = "payment_charge")
class PaymentChargeEntity(
    @Id val id: UUID,
    val orgId: UUID,
    val invoiceId: UUID,
    val amount: BigDecimal,
    @Enumerated(EnumType.STRING) val method: PaymentMethod,
    @Enumerated(EnumType.STRING) var status: ChargeStatus,
    val providerReference: String,
    val paymentCode: String,
    var failureReason: String? = null,
    val expiresAt: Instant,
    val createdAt: Instant = Instant.now(),
    var updatedAt: Instant = Instant.now(),
) {
    @Version
    var version: Long? = null
}

interface PaymentChargeJpaRepository : JpaRepository<PaymentChargeEntity, UUID> {
    fun findByIdAndOrgId(id: UUID, orgId: UUID): PaymentChargeEntity?
    fun findByProviderReference(providerReference: String): PaymentChargeEntity?
    fun findByInvoiceIdAndStatus(invoiceId: UUID, status: ChargeStatus): List<PaymentChargeEntity>
}

@Entity
@Table(name = "supplier_bill")
class SupplierBillEntity(
    @Id val id: UUID,
    val orgId: UUID,
    val contractId: UUID,
    val supplierId: UUID,
    val competence: String,
    val issueDate: LocalDate,
    val dueDate: LocalDate,
    val volumeMwh: BigDecimal,
    val amount: BigDecimal,
    var paidAmount: BigDecimal,
    var status: String,
) {
    @Version
    var version: Long? = null
}

interface SupplierBillJpaRepository : JpaRepository<SupplierBillEntity, UUID> {
    fun findByIdAndOrgId(id: UUID, orgId: UUID): SupplierBillEntity?
}

@Entity
@Table(name = "contract_terms")
class ContractTermsEntity(
    @Id val id: UUID,
    var orgId: UUID,
    var code: String,
    var type: String,
    var counterpartyId: UUID,
    var counterpartyName: String,
    var submarket: String,
    var startDate: LocalDate,
    var endDate: LocalDate,
    var monthlyVolumeMwh: BigDecimal,
    var priceBrlMwh: BigDecimal,
    var flexibilityPct: BigDecimal,
    var billingDay: Int,
    var paymentTermDays: Int,
    var status: String,
    var terminatedAt: Instant? = null,
    var updatedAt: Instant = Instant.now(),
)

interface ContractTermsJpaRepository : JpaRepository<ContractTermsEntity, UUID> {
    fun findByIdAndOrgId(id: UUID, orgId: UUID): ContractTermsEntity?
}
