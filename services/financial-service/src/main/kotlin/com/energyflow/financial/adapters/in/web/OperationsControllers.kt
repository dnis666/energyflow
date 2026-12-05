package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.application.Caller
import com.energyflow.financial.application.InstallmentPlanCommand
import com.energyflow.financial.application.InstallmentPlanView
import com.energyflow.financial.application.InvalidSignatureException
import com.energyflow.financial.application.PayablesService
import com.energyflow.financial.application.PaymentService
import com.energyflow.financial.application.QueryService
import com.energyflow.financial.application.ReceivablesService
import com.energyflow.financial.application.ReconciliationReport
import com.energyflow.financial.application.ReconciliationService
import com.energyflow.financial.application.SimulatedOutcome
import com.energyflow.financial.application.StatementLineInput
import com.energyflow.financial.application.SupplierBillCommand
import com.energyflow.financial.config.Roles
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.media.Content
import io.swagger.v3.oas.annotations.responses.ApiResponse
import io.swagger.v3.oas.annotations.responses.ApiResponses
import io.swagger.v3.oas.annotations.tags.Tag
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Pattern
import jakarta.validation.constraints.Size
import org.springframework.format.annotation.DateTimeFormat
import org.springframework.http.HttpStatus
import org.springframework.http.ProblemDetail
import org.springframework.http.ResponseEntity
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

data class InstallmentPlanRequest(
    @field:NotEmpty @field:Size(max = 50) val invoiceIds: List<UUID>,
    @field:Min(1) @field:Max(36) val installments: Int,
    @field:NotNull val firstDueDate: LocalDate?,
    val includeLateFees: Boolean = true,
)

data class SimulateRequest(
    @field:Pattern(regexp = "^(PAID|FAILED)$") val outcome: String,
    @field:Pattern(regexp = MONEY_PATTERN) val amount: String?,
    @field:Size(max = 100) val failureReason: String?,
)

data class SupplierBillRequest(
    @field:NotNull val contractId: UUID?,
    @field:Pattern(regexp = COMPETENCE_PATTERN) val competence: String,
    @field:Pattern(regexp = ENERGY_PATTERN) val volumeMwh: String?,
    @field:Pattern(regexp = MONEY_PATTERN) val amount: String?,
    val issueDate: LocalDate?,
    val dueDate: LocalDate?,
)

data class SupplierPaymentRequest(@field:Pattern(regexp = MONEY_PATTERN) val amount: String?, val paidAt: Instant?)

data class StatementLineRequest(@field:NotBlank @field:Size(max = 64) val providerReference: String, @field:Pattern(regexp = MONEY_PATTERN) val amount: String, @field:NotNull val paidAt: Instant?)

data class StatementImportRequest(@field:NotNull val periodFrom: LocalDate?, @field:NotNull val periodTo: LocalDate?, @field:Valid @field:Size(max = 100000) val lines: List<StatementLineRequest>)

data class ReconciliationItemDto(val result: String, val providerReference: String, val paymentId: UUID?, val ledgerAmount: String?, val providerAmount: String?)

data class ReconciliationReportDto(
    val statementId: UUID,
    val periodFrom: String,
    val periodTo: String,
    val source: String,
    val importedAt: String,
    val summary: Map<String, Long>,
    val items: PageResponse<ReconciliationItemDto>,
) {
    companion object {
        fun of(r: ReconciliationReport, q: PageQuery) = ReconciliationReportDto(
            r.statementId, r.periodFrom.toString(), r.periodTo.toString(), r.source, r.importedAt.toInstant().toString(), r.summary,
            PageResponse(r.items.map { ReconciliationItemDto(it.result, it.providerReference, it.paymentId, m(it.ledgerAmount), m(it.providerAmount)) }, q.page, q.size, r.totalItems),
        )
    }
}

data class StatementSimulationRequest(@field:NotNull val periodFrom: LocalDate?, @field:NotNull val periodTo: LocalDate?)

fun InstallmentPlanView.toDto() = mapOf(
    "id" to id, "customerId" to customerId, "principal" to mm(principal), "lateFees" to mm(lateFees), "total" to mm(total),
    "renegotiatedInvoiceIds" to renegotiatedInvoiceIds, "installments" to installments.map { InvoiceDto.of(it) },
)

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Receivables")
class ReceivablesController(private val receivables: ReceivablesService, private val clock: Clock) {

    @GetMapping("/receivables/aging")
    @PreAuthorize(Roles.READ)
    fun aging(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) asOf: LocalDate?): Map<String, Any?> {
        val date = asOf ?: LocalDate.now(clock)
        val rows = receivables.aging(Caller.current().orgId, date)
        return mapOf(
            "asOf" to date.toString(),
            "buckets" to rows.map { mapOf("bucket" to it.bucket.label, "code" to it.bucket.name, "count" to it.count, "outstanding" to mm(it.outstanding)) },
            "totalOutstanding" to mm(rows.fold(BigDecimal.ZERO) { a, r -> a + r.outstanding }),
        )
    }

    @PostMapping("/receivables/overdue-scan")
    @PreAuthorize(Roles.WRITE)
    @Operation(summary = "Run the overdue detection for the caller's organization now (also runs daily as a job)")
    fun overdueScan(): Map<String, Any> {
        val caller = Caller.current()
        return mapOf("markedOverdue" to receivables.markOverdue(caller.orgId, LocalDate.now(clock), caller.userId))
    }

    @PostMapping("/installment-plans")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Renegotiate OVERDUE invoices of one customer into installments (last installment absorbs rounding)")
    fun createPlan(@Valid @RequestBody req: InstallmentPlanRequest) =
        receivables.createInstallmentPlan(Caller.current(), InstallmentPlanCommand(req.invoiceIds, req.installments, req.firstDueDate!!, req.includeLateFees)).toDto()

    @GetMapping("/installment-plans/{id}")
    @PreAuthorize(Roles.READ)
    fun plan(@PathVariable id: UUID) = receivables.getInstallmentPlan(Caller.current().orgId, id).toDto()
}

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Payments")
class PaymentsController(private val payments: PaymentService, private val queries: QueryService) {

    @GetMapping("/payments")
    @PreAuthorize(Roles.READ)
    fun list(
        @RequestParam invoiceId: UUID?,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) from: LocalDate?,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) to: LocalDate?,
        @RequestParam page: Int?, @RequestParam size: Int?, @RequestParam sort: String?,
    ): PageResponse<Map<String, Any?>> {
        val q = PageQuery.of(page, size, sort, mapOf("paidAt" to "p.paid_at", "amount" to "p.amount"), "paidAt,desc")
        val (rows, total) = queries.payments(Caller.current().orgId, invoiceId, from, to, q.orderBy, q.size, q.offset)
        return PageResponse(rows.map {
            mapOf(
                "id" to it.id, "invoiceId" to it.invoiceId, "invoiceNumber" to it.invoiceNumber, "customerId" to it.customerId,
                "amount" to mm(it.amount), "feeAmount" to mm(it.feeAmount), "method" to it.method, "paidAt" to it.paidAt.toInstant().toString(),
                "providerReference" to it.providerReference, "reconciled" to it.reconciled,
            )
        }, q.page, q.size, total)
    }

    @GetMapping("/charges/{id}")
    @PreAuthorize(Roles.READ)
    fun charge(@PathVariable id: UUID) = ChargeDto.of(payments.getCharge(Caller.current(), id))

    @PostMapping("/charges/{id}/simulate")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(summary = "Ask the simulated provider to settle or fail the charge; the result arrives through the signed webhook")
    @ApiResponses(
        ApiResponse(responseCode = "202", description = "Simulation accepted; the provider will call the webhook"),
        ApiResponse(responseCode = "404", description = "Charge not found in the caller's organization", content = [Content(mediaType = "application/problem+json")]),
        ApiResponse(responseCode = "409", description = "charge-not-pending: the charge is already CONFIRMED, FAILED or REJECTED", content = [Content(mediaType = "application/problem+json")]),
    )
    fun simulate(@PathVariable id: UUID, @Valid @RequestBody req: SimulateRequest) =
        ChargeDto.of(payments.simulate(Caller.current(), id, SimulatedOutcome.valueOf(req.outcome), req.amount?.let { BigDecimal(it) }, req.failureReason))
}

@RestController
@RequestMapping("/api/v1/financial/webhooks")
@Tag(name = "Webhooks")
class WebhookController(private val payments: PaymentService) {

    @PostMapping("/payment-provider")
    @Operation(summary = "Payment provider callback. Authenticated by HMAC-SHA256 of the raw body in X-Provider-Signature (sha256=<hex>)")
    fun providerWebhook(@RequestBody body: ByteArray, @RequestHeader("X-Provider-Signature", required = false) signature: String?): Map<String, String> =
        mapOf("outcome" to payments.handleWebhook(body, signature).outcome)

    @ExceptionHandler(InvalidSignatureException::class)
    fun invalidSignature(ex: InvalidSignatureException, req: HttpServletRequest): ResponseEntity<ProblemDetail> =
        ResponseEntity.status(HttpStatus.UNAUTHORIZED).contentType(org.springframework.http.MediaType.APPLICATION_PROBLEM_JSON)
            .body(Problems.of(HttpStatus.UNAUTHORIZED, ex.code, "Invalid signature", ex.message, req.requestURI))
}

@RestController
@RequestMapping("/api/v1/financial/payables")
@Tag(name = "Payables")
class PayablesController(private val payables: PayablesService) {

    @GetMapping
    @PreAuthorize(Roles.READ)
    fun list(@RequestParam status: String?, @RequestParam page: Int?, @RequestParam size: Int?, @RequestParam sort: String?): PageResponse<Map<String, Any?>> {
        val q = PageQuery.of(page, size, sort, mapOf("dueDate" to "b.due_date", "amount" to "b.amount", "competence" to "b.competence"), "dueDate,desc")
        val (rows, total) = payables.list(Caller.current().orgId, status, q.orderBy, q.size, q.offset)
        return PageResponse(rows.map {
            mapOf(
                "id" to it.id, "contractId" to it.contractId, "supplierId" to it.supplierId, "supplierName" to it.supplierName, "competence" to it.competence,
                "issueDate" to it.issueDate.toString(), "dueDate" to it.dueDate.toString(), "volumeMwh" to it.volumeMwh.toPlainString(),
                "amount" to mm(it.amount), "paidAmount" to mm(it.paidAmount), "outstanding" to mm(it.amount - it.paidAmount), "status" to it.status,
            )
        }, q.page, q.size, total)
    }

    @PostMapping
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    fun register(@Valid @RequestBody req: SupplierBillRequest): Map<String, Any?> {
        val b = payables.registerBill(Caller.current(), SupplierBillCommand(req.contractId!!, req.competence, req.volumeMwh?.let { BigDecimal(it) }, req.amount?.let { BigDecimal(it) }, req.issueDate, req.dueDate))
        return mapOf("id" to b.id, "amount" to mm(b.amount), "dueDate" to b.dueDate.toString(), "status" to b.status)
    }

    @PostMapping("/{id}/payments")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    fun pay(@PathVariable id: UUID, @Valid @RequestBody req: SupplierPaymentRequest): Map<String, Any?> {
        val b = payables.pay(Caller.current(), id, req.amount?.let { BigDecimal(it) }, req.paidAt)
        return mapOf("id" to b.id, "amount" to mm(b.amount), "paidAmount" to mm(b.paidAmount), "status" to b.status)
    }
}

@RestController
@RequestMapping("/api/v1/financial/reconciliation")
@Tag(name = "Reconciliation")
class ReconciliationController(private val reconciliation: ReconciliationService) {

    @PostMapping("/statements")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Import a provider statement and reconcile it against confirmed payments of the period")
    fun import(@Valid @RequestBody req: StatementImportRequest): ReconciliationReportDto {
        val caller = Caller.current()
        val id = reconciliation.import(caller, req.periodFrom!!, req.periodTo!!, req.lines.map { StatementLineInput(it.providerReference, BigDecimal(it.amount), it.paidAt!!) })
        return report(id, null, 0, 50)
    }

    @PostMapping("/statements/simulate")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Generate a simulated provider statement (with deliberate discrepancies) and reconcile it")
    fun simulate(@Valid @RequestBody req: StatementSimulationRequest): ReconciliationReportDto {
        val id = reconciliation.simulate(Caller.current(), req.periodFrom!!, req.periodTo!!)
        return report(id, null, 0, 50)
    }

    @GetMapping("/statements")
    @PreAuthorize(Roles.READ)
    fun statements() = reconciliation.listStatements(Caller.current().orgId)

    @GetMapping("/statements/{id}")
    @PreAuthorize(Roles.READ)
    fun report(@PathVariable id: UUID, @RequestParam result: String?, @RequestParam page: Int?, @RequestParam size: Int?): ReconciliationReportDto {
        val q = PageQuery.of(page, size, null, mapOf("id" to "id"), "id")
        return ReconciliationReportDto.of(reconciliation.report(Caller.current().orgId, id, result, q.size, q.offset), q)
    }
}

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Audit")
class AuditController(private val queries: QueryService) {

    @GetMapping("/audit-log")
    @PreAuthorize(Roles.AUDIT)
    @Operation(summary = "Append-only financial audit trail (AUDITOR and ADMIN only)")
    fun audit(
        @RequestParam entityType: String?, @RequestParam entityId: String?, @RequestParam action: String?,
        @RequestParam page: Int?, @RequestParam size: Int?,
    ): PageResponse<Map<String, Any?>> {
        val q = PageQuery.of(page, size, null, mapOf("id" to "id"), "id,desc")
        val (rows, total) = queries.audit(Caller.current().orgId, entityType, entityId, action, q.size, q.offset)
        return PageResponse(rows.map {
            mapOf(
                "id" to it.id, "actor" to it.actor, "action" to it.action, "entityType" to it.entityType, "entityId" to it.entityId,
                "beforeHash" to it.beforeHash, "afterHash" to it.afterHash, "correlationId" to it.correlationId, "details" to it.details,
                "occurredAt" to it.occurredAt.toInstant().toString(),
            )
        }, q.page, q.size, total)
    }
}
