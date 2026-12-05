package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.application.BillingService
import com.energyflow.financial.application.Caller
import com.energyflow.financial.application.InvoiceFilter
import com.energyflow.financial.application.ManualInvoiceCommand
import com.energyflow.financial.application.PaymentService
import com.energyflow.financial.application.QueryService
import com.energyflow.financial.application.ReceivablesService
import com.energyflow.financial.config.Roles
import com.energyflow.financial.domain.payments.PaymentMethod
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.tags.Tag
import jakarta.validation.Valid
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import org.springframework.format.annotation.DateTimeFormat
import org.springframework.http.HttpStatus
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class ManualInvoiceRequest(
    @field:NotNull val contractId: UUID?,
    @field:Pattern(regexp = COMPETENCE_PATTERN) val competence: String,
    @field:Pattern(regexp = ENERGY_PATTERN) val billableMwh: String,
    @field:Pattern(regexp = MONEY_PATTERN) val priceBrlMwh: String?,
)

data class ChargeRequest(
    @field:Pattern(regexp = MONEY_PATTERN) val amount: String?,
    @field:Pattern(regexp = "^(PIX|BOLETO)$") val method: String,
)

data class ManualPaymentRequest(
    @field:Pattern(regexp = MONEY_PATTERN) val amount: String,
    @field:Pattern(regexp = "^(PIX|BOLETO|TED)$") val method: String = "TED",
    val paidAt: Instant?,
    @field:Size(max = 64) val reference: String?,
)

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Invoices")
class InvoiceController(
    private val billing: BillingService,
    private val receivables: ReceivablesService,
    private val payments: PaymentService,
    private val queries: QueryService,
    private val clock: Clock,
) {
    private val sortable = mapOf(
        "issueDate" to "i.issue_date", "dueDate" to "i.due_date", "amount" to "i.amount", "number" to "i.number", "status" to "i.status",
    )

    @GetMapping("/invoices")
    @PreAuthorize(Roles.READ)
    fun list(
        @RequestParam status: String?, @RequestParam customerId: UUID?, @RequestParam competence: String?, @RequestParam kind: String?,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) dueFrom: LocalDate?,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) dueTo: LocalDate?,
        @RequestParam page: Int?, @RequestParam size: Int?, @RequestParam sort: String?,
    ): PageResponse<InvoiceDto> {
        val q = PageQuery.of(page, size, sort, sortable, "issueDate,desc")
        val (rows, total) = receivables.list(Caller.current().orgId, InvoiceFilter(status, customerId, competence, kind, dueFrom, dueTo), q.orderBy, q.size, q.offset)
        return PageResponse(rows.map { InvoiceDto.of(it) }, q.page, q.size, total)
    }

    @GetMapping("/invoices/{id}")
    @PreAuthorize(Roles.READ)
    fun get(@PathVariable id: UUID): Map<String, Any?> {
        val org = Caller.current().orgId
        val inv = receivables.get(org, id)
        val (paymentRows, _) = queries.payments(org, id, null, null, "p.paid_at", 200, 0)
        return mapOf(
            "invoice" to InvoiceDto.of(inv),
            "items" to receivables.items(id),
            "payments" to paymentRows.map { mapOf("id" to it.id, "amount" to mm(it.amount), "feeAmount" to mm(it.feeAmount), "method" to it.method, "paidAt" to it.paidAt.toInstant().toString(), "providerReference" to it.providerReference, "reconciled" to it.reconciled) },
            "charges" to queries.charges(org, id),
            "attempts" to queries.attempts(org, id),
        )
    }

    @PostMapping("/invoices")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Manually issue the energy invoice of a contract/competence (same rules as the consumption event)")
    fun issue(@Valid @RequestBody req: ManualInvoiceRequest) = InvoiceDto.of(
        billing.issueManual(Caller.current(), ManualInvoiceCommand(req.contractId!!, req.competence, BigDecimal(req.billableMwh), req.priceBrlMwh?.let { BigDecimal(it) })),
    )

    @GetMapping("/invoices/{id}/late-fee")
    @PreAuthorize(Roles.READ)
    @Operation(summary = "Quote of fine (2%) + interest (1% a.m. pro rata die) on the outstanding balance")
    fun lateFee(@PathVariable id: UUID, @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) asOf: LocalDate?): Map<String, Any?> {
        val (inv, fee) = receivables.lateFeeQuote(Caller.current().orgId, id, asOf ?: LocalDate.now(clock))
        return mapOf(
            "invoiceId" to inv.id, "outstanding" to mm(inv.outstanding), "dueDate" to inv.dueDate.toString(), "daysLate" to fee.daysLate,
            "fine" to mm(fee.fine), "interest" to mm(fee.interest), "total" to mm(fee.total),
            "rule" to "multa 2% + juros 1% a.m. pro rata die (30 dias), juros simples, arredondamento HALF_EVEN por componente",
        )
    }

    @PostMapping("/invoices/{id}/charges")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a PIX/boleto charge at the simulated payment provider")
    fun charge(@PathVariable id: UUID, @Valid @RequestBody req: ChargeRequest) =
        ChargeDto.of(payments.createCharge(Caller.current(), id, req.amount?.let { BigDecimal(it) }, PaymentMethod.valueOf(req.method)))

    @PostMapping("/invoices/{id}/payments")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Register a payment received outside the provider flow (e.g. TED); partial payments allowed, overpayment rejected")
    fun registerPayment(@PathVariable id: UUID, @Valid @RequestBody req: ManualPaymentRequest): Map<String, Any?> {
        val p = payments.registerManualPayment(Caller.current(), id, BigDecimal(req.amount), PaymentMethod.valueOf(req.method), req.paidAt, req.reference)
        return mapOf(
            "paymentId" to p.id, "invoiceId" to p.invoiceId, "amount" to mm(p.amount), "feeAmount" to mm(p.fee), "method" to p.method.name,
            "paidAt" to p.paidAt.toString(), "providerReference" to p.providerReference, "invoiceStatus" to p.invoiceStatus.name,
            "invoicePaidAmount" to mm(p.invoicePaidAmount),
        )
    }

    @GetMapping("/billing-schedule")
    @PreAuthorize(Roles.READ)
    fun schedule(@RequestParam contractId: UUID?, @RequestParam status: String?, @RequestParam page: Int?, @RequestParam size: Int?): PageResponse<Map<String, Any?>> {
        val q = PageQuery.of(page, size, null, mapOf("plannedIssueDate" to "planned_issue_date"), "plannedIssueDate")
        val (rows, total) = queries.billingSchedule(Caller.current().orgId, contractId, status, q.size, q.offset)
        return PageResponse(rows, q.page, q.size, total)
    }
}
