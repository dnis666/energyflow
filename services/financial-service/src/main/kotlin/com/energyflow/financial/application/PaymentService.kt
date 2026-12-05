package com.energyflow.financial.application

import com.energyflow.financial.adapters.out.persistence.InvoiceEntity
import com.energyflow.financial.adapters.out.persistence.InvoiceJpaRepository
import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.adapters.out.persistence.PaymentChargeEntity
import com.energyflow.financial.adapters.out.persistence.PaymentChargeJpaRepository
import com.energyflow.financial.config.AppProperties
import com.energyflow.financial.config.Topics
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.ConflictException
import com.energyflow.financial.domain.DomainException
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.NotFoundException
import com.energyflow.financial.domain.ledger.Postings
import com.energyflow.financial.domain.money
import com.energyflow.financial.domain.payments.ChargeStatus
import com.energyflow.financial.domain.payments.PaymentMethod
import com.energyflow.financial.domain.payments.ProviderFees
import com.energyflow.financial.domain.payments.WebhookSignature
import com.energyflow.financial.domain.receivables.InvoiceStatus
import com.energyflow.financial.domain.receivables.ReceivableRules
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal
import java.sql.Timestamp
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class PaymentRecord(
    val id: UUID, val invoiceId: UUID, val amount: BigDecimal, val fee: BigDecimal, val method: PaymentMethod,
    val paidAt: Instant, val providerReference: String, val invoiceStatus: InvoiceStatus, val invoicePaidAmount: BigDecimal,
)

data class WebhookResult(val outcome: String)

class InvalidSignatureException : DomainException("invalid-signature", "webhook signature is invalid")

@Service
class PaymentService(
    private val jdbc: JdbcClient,
    private val invoices: InvoiceJpaRepository,
    private val charges: PaymentChargeJpaRepository,
    private val ledger: LedgerRepository,
    private val outbox: OutboxService,
    private val audit: AuditService,
    private val provider: PaymentProviderPort,
    private val retry: TransactionRetry,
    private val mapper: JsonMapper,
    private val props: AppProperties,
    private val clock: Clock,
) {
    private val log = LoggerFactory.getLogger(PaymentService::class.java)

    fun createCharge(caller: Caller, invoiceId: UUID, amount: BigDecimal?, method: PaymentMethod): PaymentChargeEntity = retry.run {
        if (method == PaymentMethod.TED) throw BusinessRuleException("unsupported-method", "charges support PIX or BOLETO; register TED transfers as payments")
        val invoice = invoices.findByIdAndOrgId(invoiceId, caller.orgId) ?: throw NotFoundException("invoice", invoiceId)
        if (!invoice.status.isReceivable) throw BusinessRuleException("invoice-not-payable", "invoice ${invoice.number} is ${invoice.status}")
        val pending = charges.findByInvoiceIdAndStatus(invoiceId, ChargeStatus.PENDING).fold(Money.ZERO) { a, c -> a + c.amount }
        val available = (invoice.outstanding - pending).money()
        val value = (amount ?: available).money()
        if (value.signum() <= 0) throw BusinessRuleException("nothing-to-charge", "invoice has no outstanding balance free of pending charges")
        if (value > available) throw BusinessRuleException("overpayment", "charge $value exceeds the outstanding balance not yet charged ($available)")
        val pc = provider.createCharge(value, method, "Fatura ${invoice.number}")
        val charge = PaymentChargeEntity(
            id = UUID.randomUUID(), orgId = caller.orgId, invoiceId = invoiceId, amount = value, method = method,
            status = ChargeStatus.PENDING, providerReference = pc.providerReference, paymentCode = pc.paymentCode, expiresAt = pc.expiresAt,
        )
        charges.save(charge)
        audit.record(caller.orgId, caller.userId, "CHARGE_CREATED", "payment_charge", charge.id, null,
            mapOf("invoiceId" to invoiceId, "amount" to Money.format(value), "method" to method.name, "providerReference" to pc.providerReference))
        charge
    }

    fun getCharge(caller: Caller, chargeId: UUID): PaymentChargeEntity =
        charges.findByIdAndOrgId(chargeId, caller.orgId) ?: throw NotFoundException("charge", chargeId)

    fun simulate(caller: Caller, chargeId: UUID, outcome: SimulatedOutcome, amount: BigDecimal?, failureReason: String?): PaymentChargeEntity {
        val charge = getCharge(caller, chargeId)
        if (charge.status != ChargeStatus.PENDING) throw ConflictException("charge-not-pending", "charge is ${charge.status}")
        provider.simulate(charge.providerReference, outcome, (amount ?: charge.amount).money(), failureReason ?: if (outcome == SimulatedOutcome.FAILED) "SALDO_INSUFICIENTE" else null)
        audit.record(caller.orgId, caller.userId, "CHARGE_SIMULATION_REQUESTED", "payment_charge", charge.id, null, mapOf("outcome" to outcome.name))
        return charge
    }

    fun handleWebhook(body: ByteArray, signature: String?): WebhookResult {
        if (!WebhookSignature.verify(props.paymentProvider.webhookSecret, body, signature)) throw InvalidSignatureException()
        val node: JsonNode = mapper.readTree(body)
        val eventId = node.str("eventId")
        val type = node.str("type")
        val reference = node.str("providerReference")
        if (eventId.isNullOrBlank() || reference.isNullOrBlank() || type !in setOf("CHARGE_PAID", "CHARGE_FAILED")) {
            throw IllegalArgumentException("malformed webhook payload")
        }
        val amount = BigDecimal(node.str("amount") ?: "0").money()
        val occurredAt = node.str("occurredAt")?.let { Instant.parse(it) } ?: Instant.now(clock)
        val failureReason = node.str("failureReason")

        return retry.run {
            val fresh = jdbc.sql(
                """insert into provider_webhook_event (provider_event_id, provider_reference, event_type, payload, outcome)
                   values (:id, :ref, :type, :payload, 'PROCESSING') on conflict (provider_event_id) do nothing""",
            ).param("id", eventId).param("ref", reference).param("type", type).param("payload", String(body)).update()
            if (fresh == 0) {
                log.info("duplicate webhook {} ignored", eventId)
                return@run WebhookResult("DUPLICATE")
            }
            val outcome = processWebhook(type!!, reference, amount, occurredAt, failureReason)
            jdbc.sql("update provider_webhook_event set outcome = :o where provider_event_id = :id").param("o", outcome).param("id", eventId).update()
            WebhookResult(outcome)
        }
    }

    private fun processWebhook(type: String, reference: String, amount: BigDecimal, occurredAt: Instant, failureReason: String?): String {
        val charge = charges.findByProviderReference(reference) ?: return "UNKNOWN_REFERENCE".also { log.warn("webhook for unknown reference {}", reference) }
        if (charge.status != ChargeStatus.PENDING) return "IGNORED_${charge.status}"
        val invoice = invoices.findByIdAndOrgId(charge.invoiceId, charge.orgId) ?: return "UNKNOWN_INVOICE"
        if (type == "CHARGE_FAILED") {
            failCharge(charge, invoice, ChargeStatus.FAILED, failureReason ?: "FALHA_PROVEDOR", occurredAt)
            return "FAILED"
        }
        return try {
            applyPayment(charge.orgId, invoice, amount, charge.method, occurredAt, reference, charge.id, SystemActors.PROVIDER)
            charge.status = ChargeStatus.CONFIRMED
            charge.updatedAt = Instant.now(clock)
            charges.save(charge)
            "CONFIRMED"
        } catch (ex: BusinessRuleException) {
            failCharge(charge, invoice, ChargeStatus.REJECTED, "REJEITADO_${ex.code.uppercase().replace('-', '_')}: estorno simulado ao pagador", occurredAt)
            "REJECTED"
        }
    }

    private fun failCharge(charge: PaymentChargeEntity, invoice: InvoiceEntity, status: ChargeStatus, reason: String, at: Instant) {
        charge.status = status
        charge.failureReason = reason
        charge.updatedAt = Instant.now(clock)
        charges.save(charge)
        val attemptId = UUID.randomUUID()
        jdbc.sql(
            """insert into payment_attempt (id, org_id, invoice_id, charge_id, amount, method, attempted_at, status, failure_reason, provider_reference)
               values (:id, :org, :inv, :charge, :amount, :method, :at, :status, :reason, :ref)""",
        ).param("id", attemptId).param("org", charge.orgId).param("inv", invoice.id).param("charge", charge.id).param("amount", charge.amount)
            .param("method", charge.method.name).param("at", Timestamp.from(at)).param("status", status.name).param("reason", reason)
            .param("ref", charge.providerReference).update()
        outbox.enqueue(
            charge.orgId, Topics.PAYMENT_FAILED, invoice.id,
            mapOf(
                "attemptId" to attemptId.toString(), "invoiceId" to invoice.id.toString(), "customerId" to invoice.customerId.toString(),
                "amount" to Money.format(charge.amount), "reason" to reason, "attemptedAt" to at.toString(),
            ),
        )
        audit.record(charge.orgId, SystemActors.PROVIDER, "PAYMENT_${status.name}", "payment_charge", charge.id, null, mapOf("reason" to reason))
    }

    fun registerManualPayment(caller: Caller, invoiceId: UUID, amount: BigDecimal, method: PaymentMethod, paidAt: Instant?, reference: String?): PaymentRecord =
        retry.run {
            val invoice = invoices.findByIdAndOrgId(invoiceId, caller.orgId) ?: throw NotFoundException("invoice", invoiceId)
            val ref = reference?.takeIf { it.isNotBlank() } ?: ("MAN-" + UUID.randomUUID().toString().replace("-", "").take(12).uppercase())
            if (paymentReferenceExists(caller.orgId, ref)) {
                throw ConflictException("duplicate-payment-reference", "A payment with reference '$ref' is already registered")
            }
            applyPayment(caller.orgId, invoice, amount, method, paidAt ?: Instant.now(clock), ref, null, caller.userId)
        }

    private fun paymentReferenceExists(orgId: UUID, reference: String): Boolean =
        jdbc.sql("select exists (select 1 from payment where org_id = :org and provider_reference = :ref)")
            .param("org", orgId).param("ref", reference).query(Boolean::class.java).single()

    /** Must run inside a transaction. Optimistic locking on the invoice serializes concurrent payments. */
    fun applyPayment(
        orgId: UUID, invoice: InvoiceEntity, amount: BigDecimal, method: PaymentMethod, paidAt: Instant,
        providerReference: String, chargeId: UUID?, actor: String,
    ): PaymentRecord {
        val before = invoice.snapshot()
        val today = LocalDate.now(clock)
        val result = ReceivableRules.applyPayment(invoice.status, invoice.amount, invoice.paidAmount, amount, invoice.dueDate, today)
        invoice.paidAmount = result.paidAmount
        invoice.status = result.status
        invoice.updatedAt = Instant.now(clock)
        invoices.saveAndFlush(invoice)

        val paymentId = UUID.randomUUID()
        val value = amount.money()
        val fee = ProviderFees.feeFor(method, value)
        val paidDate = paidAt.atZone(clock.zone).toLocalDate()
        jdbc.sql(
            """insert into payment (id, org_id, invoice_id, customer_id, charge_id, amount, fee_amount, method, paid_at, provider_reference, status)
               values (:id, :org, :inv, :cust, :charge, :amount, :fee, :method, :paidAt, :ref, 'CONFIRMED')""",
        ).param("id", paymentId).param("org", orgId).param("inv", invoice.id).param("cust", invoice.customerId).param("charge", chargeId)
            .param("amount", value).param("fee", fee).param("method", method.name).param("paidAt", Timestamp.from(paidAt)).param("ref", providerReference).update()
        jdbc.sql(
            """insert into payment_attempt (id, org_id, invoice_id, charge_id, amount, method, attempted_at, status, provider_reference)
               values (:id, :org, :inv, :charge, :amount, :method, :at, 'CONFIRMED', :ref)""",
        ).param("id", UUID.randomUUID()).param("org", orgId).param("inv", invoice.id).param("charge", chargeId).param("amount", value)
            .param("method", method.name).param("at", Timestamp.from(paidAt)).param("ref", providerReference).update()

        ledger.post(Postings.paymentReceived(orgId, paymentId, invoice.number, invoice.customerId, value, paidDate), actor)
        if (fee.signum() > 0) ledger.post(Postings.bankFee(orgId, paymentId, invoice.number, fee, paidDate), actor)

        outbox.enqueue(
            orgId, Topics.PAYMENT_CONFIRMED, invoice.id,
            mapOf(
                "paymentId" to paymentId.toString(), "invoiceId" to invoice.id.toString(), "customerId" to invoice.customerId.toString(),
                "amount" to Money.format(value), "paidAt" to paidAt.toString(), "method" to method.name,
                "invoiceStatus" to if (result.status == InvoiceStatus.PAID) "PAID" else "PARTIALLY_PAID",
            ),
        )
        audit.record(orgId, actor, "PAYMENT_CONFIRMED", "invoice", invoice.id, before, invoice.snapshot(),
            mapOf("paymentId" to paymentId, "amount" to Money.format(value), "method" to method.name, "providerReference" to providerReference))
        return PaymentRecord(paymentId, invoice.id, value, fee, method, paidAt, providerReference, result.status, result.paidAmount)
    }
}
