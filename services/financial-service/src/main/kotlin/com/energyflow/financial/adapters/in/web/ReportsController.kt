package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.application.Caller
import com.energyflow.financial.application.QueryService
import com.energyflow.financial.application.ReportingService
import com.energyflow.financial.config.Roles
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.tags.Tag
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.util.UUID

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Reports")
class ReportsController(private val reporting: ReportingService, private val queries: QueryService) {

    @GetMapping("/dashboard")
    @PreAuthorize(Roles.READ)
    @Operation(summary = "Financial KPIs computed from persisted data for the months from..to (YYYY-MM)")
    fun dashboard(@RequestParam from: String?, @RequestParam to: String?): Map<String, Any?> {
        val d = reporting.dashboard(Caller.current().orgId, from, to)
        return mapOf(
            "from" to d.from, "to" to d.to, "asOf" to d.asOf.toString(),
            "kpis" to mapOf(
                "revenueRecognized" to mm(d.revenueRecognized), "received" to mm(d.received), "arOutstanding" to mm(d.arOutstanding),
                "lateFeesOutstanding" to mm(d.lateFeesOutstanding), "overdueAmount" to mm(d.overdueAmount), "overdueCount" to d.overdueCount,
                "dsoDays" to d.dsoDays?.toPlainString(), "apOutstanding" to mm(d.apOutstanding), "cashPosition" to mm(d.cashPosition),
                "settlementResult" to mm(d.settlementResult), "defaultRatePct" to d.defaultRatePct?.toPlainString(),
            ),
            "monthly" to d.months.map {
                mapOf("month" to it.month, "revenueRecognized" to mm(it.revenueRecognized), "invoiced" to mm(it.invoiced), "received" to mm(it.received), "settlementResult" to mm(it.settlementResult))
            },
            "computedInMs" to d.computedInMs,
        )
    }

    @GetMapping("/cash-flow")
    @PreAuthorize(Roles.READ)
    @Operation(summary = "Realized (ledger cash movements) and projected (open AR/AP, scheduled billing/payables) cash flow by month")
    fun cashFlow(@RequestParam from: String?, @RequestParam to: String?) = reporting.cashFlow(Caller.current().orgId, from, to).map {
        mapOf(
            "month" to it.month, "realizedInflow" to mm(it.realizedInflow), "realizedOutflow" to mm(it.realizedOutflow), "realizedNet" to mm(it.realizedNet),
            "projectedReceivables" to mm(it.projectedReceivables), "projectedScheduledBilling" to mm(it.projectedScheduledBilling),
            "projectedPayables" to mm(it.projectedPayables), "projectedScheduledPayables" to mm(it.projectedScheduledPayables), "projectedNet" to mm(it.projectedNet),
        )
    }

    @GetMapping("/credit-exposure/top-risk")
    @PreAuthorize(Roles.READ)
    fun topRisk(@RequestParam limit: Int?) = reporting.topRisk(Caller.current().orgId, (limit ?: 20).coerceIn(1, 100)).map { CreditExposureDto.of(it) }

    @GetMapping("/customers")
    @PreAuthorize(Roles.READ)
    fun customers(@RequestParam q: String?, @RequestParam page: Int?, @RequestParam size: Int?, @RequestParam sort: String?): PageResponse<Map<String, Any?>> {
        val pq = PageQuery.of(page, size, sort, mapOf("legalName" to "legal_name", "creditLimit" to "credit_limit", "riskRating" to "risk_rating"), "legalName")
        val (rows, total) = queries.customers(Caller.current().orgId, q, pq.orderBy, pq.size, pq.offset)
        return PageResponse(rows.map { mapOf("id" to it.id, "legalName" to it.legalName, "cnpj" to it.cnpj, "creditLimit" to mm(it.creditLimit), "riskRating" to it.riskRating, "status" to it.status) }, pq.page, pq.size, total)
    }

    @GetMapping("/customers/{id}")
    @PreAuthorize(Roles.READ)
    fun customer(@PathVariable id: UUID): Map<String, Any?> {
        val c = queries.customer(Caller.current().orgId, id)
        return mapOf("id" to c.id, "legalName" to c.legalName, "cnpj" to c.cnpj, "creditLimit" to mm(c.creditLimit), "riskRating" to c.riskRating, "status" to c.status)
    }

    @GetMapping("/customers/{id}/credit-exposure")
    @PreAuthorize(Roles.READ)
    fun exposure(@PathVariable id: UUID) = CreditExposureDto.of(reporting.creditExposure(Caller.current().orgId, id))

    @GetMapping("/settlements")
    @PreAuthorize(Roles.READ)
    @Operation(summary = "Simulated CCEE-like settlement results (not an official CCEE integration)")
    fun settlements(@RequestParam from: String?, @RequestParam to: String?) = reporting.settlements(Caller.current().orgId, from, to)
}
