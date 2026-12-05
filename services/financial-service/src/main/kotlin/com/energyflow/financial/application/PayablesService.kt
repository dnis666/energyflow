package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.adapters.out.persistence.SupplierBillEntity
import com.energyflow.financial.adapters.out.persistence.SupplierBillJpaRepository
import com.energyflow.financial.adapters.out.persistence.ContractTermsJpaRepository
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.Competence
import com.energyflow.financial.domain.ConflictException
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.billing.EnergyInvoiceCalculator
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.money
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.sql.Timestamp
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class SupplierBillRow(
    val id: UUID, val contractId: UUID, val supplierId: UUID, val supplierName: String?, val competence: String, val issueDate: LocalDate,
    val dueDate: LocalDate, val volumeMwh: BigDecimal, val amount: BigDecimal, val paidAmount: BigDecimal, val status: String,
)

data class SupplierBillCommand(val contractId: UUID, val competence: String, val volumeMwh: BigDecimal?, val amount: BigDecimal?, val issueDate: LocalDate?, val dueDate: LocalDate?)

@Service
class PayablesService(
    private val jdbc: JdbcClient,
    private val bills: SupplierBillJpaRepository,
    private val contracts: ContractTermsJpaRepository,
    private val ledger: LedgerRepository,
    private val audit: AuditService,
    private val retry: TransactionRetry,
    private val clock: Clock,
) {
    fun list(orgId: UUID, status: String?, orderBy: String, limit: Int, offset: Long): Pair<List<SupplierBillRow>, Long> {
        val where = "b.org_id = :org" + (status?.let { " and b.status = :status" } ?: "")
        val params = buildMap<String, Any> { put("org", orgId); status?.let { put("status", it) } }
        val total = jdbc.sql("select count(*) from supplier_bill b where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql(
            """select b.id, b.contract_id, b.supplier_id, s.name, b.competence, b.issue_date, b.due_date, b.volume_mwh, b.amount, b.paid_amount, b.status
               from supplier_bill b left join supplier s on s.id = b.supplier_id where $where order by $orderBy, b.id limit :limit offset :offset""",
        ).params(params).param("limit", limit).param("offset", offset).query { rs, _ ->
            SupplierBillRow(
                rs.getObject(1, UUID::class.java), rs.getObject(2, UUID::class.java), rs.getObject(3, UUID::class.java), rs.getString(4), rs.getString(5),
                rs.getObject(6, LocalDate::class.java), rs.getObject(7, LocalDate::class.java), rs.getBigDecimal(8), rs.getBigDecimal(9), rs.getBigDecimal(10), rs.getString(11),
            )
        }.list()
        return rows to total
    }

    fun registerBill(caller: Caller, cmd: SupplierBillCommand): SupplierBillEntity = retry.run {
        Competence.parse(cmd.competence)
        val contract = contracts.findByIdAndOrgId(cmd.contractId, caller.orgId) ?: throw NotFoundException("contract", cmd.contractId)
        if (contract.type != "PURCHASE") throw BusinessRuleException("not-a-purchase-contract", "supplier bills require a PURCHASE contract")
        val volume = cmd.volumeMwh ?: contract.monthlyVolumeMwh
        val amount = (cmd.amount ?: EnergyInvoiceCalculator.amount(volume, contract.priceBrlMwh)).money()
        if (amount.signum() <= 0) throw BusinessRuleException("invalid-amount", "amount must be positive")
        val exists = jdbc.sql("select count(*) from supplier_bill where contract_id = :c and competence = :comp").param("c", contract.id).param("comp", cmd.competence)
            .query(Long::class.java).single()
        if (exists > 0) throw ConflictException("bill-already-registered", "a bill already exists for this contract and competence")
        val issue = cmd.issueDate ?: LocalDate.now(clock)
        val bill = SupplierBillEntity(
            UUID.randomUUID(), caller.orgId, contract.id, contract.counterpartyId, cmd.competence, issue, cmd.dueDate ?: issue.plusDays(contract.paymentTermDays.toLong()),
            volume, amount, Money.ZERO, "OPEN",
        )
        bills.saveAndFlush(bill)
        jdbc.sql("update payable_schedule set status = 'BILLED', updated_at = now() where contract_id = :c and competence = :comp and org_id = :org")
            .param("c", contract.id).param("comp", cmd.competence).param("org", caller.orgId).update()
        ledger.post(Postings.supplierBill(caller.orgId, bill.id, cmd.competence, amount, issue), caller.userId)
        audit.record(caller.orgId, caller.userId, "SUPPLIER_BILL_REGISTERED", "supplier_bill", bill.id, null, mapOf("amount" to Money.format(amount)))
        bill
    }

    fun pay(caller: Caller, billId: UUID, amount: BigDecimal?, paidAt: Instant?): SupplierBillEntity = retry.run {
        val bill = bills.findByIdAndOrgId(billId, caller.orgId) ?: throw NotFoundException("supplier bill", billId)
        val outstanding = (bill.amount - bill.paidAmount).money()
        val value = (amount ?: outstanding).money()
        if (bill.status == "PAID" || outstanding.signum() <= 0) throw BusinessRuleException("bill-already-paid", "supplier bill is already paid")
        if (value.signum() <= 0) throw BusinessRuleException("invalid-amount", "amount must be positive")
        if (value > outstanding) throw BusinessRuleException("overpayment", "payment $value exceeds outstanding $outstanding")
        val before = mapOf("paidAmount" to bill.paidAmount.toPlainString(), "status" to bill.status)
        bill.paidAmount = (bill.paidAmount + value).money()
        bill.status = if (bill.paidAmount.compareTo(bill.amount) == 0) "PAID" else "PARTIALLY_PAID"
        bills.saveAndFlush(bill)
        val at = paidAt ?: Instant.now(clock)
        val paymentId = UUID.randomUUID()
        jdbc.sql("insert into supplier_payment (id, org_id, bill_id, amount, paid_at, method) values (:id, :org, :bill, :amount, :at, 'TED')")
            .param("id", paymentId).param("org", caller.orgId).param("bill", bill.id).param("amount", value).param("at", Timestamp.from(at)).update()
        ledger.post(Postings.supplierPayment(caller.orgId, paymentId, bill.competence, value, at.atZone(clock.zone).toLocalDate()), caller.userId)
        audit.record(caller.orgId, caller.userId, "SUPPLIER_PAYMENT_REGISTERED", "supplier_bill", bill.id, before,
            mapOf("paidAmount" to bill.paidAmount.toPlainString(), "status" to bill.status), mapOf("paymentId" to paymentId))
        bill
    }
}
