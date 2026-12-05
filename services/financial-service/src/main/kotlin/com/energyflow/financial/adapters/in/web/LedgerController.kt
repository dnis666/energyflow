package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.adapters.out.persistence.LedgerRepository
import com.energyflow.financial.application.Caller
import com.energyflow.financial.application.LedgerService
import com.energyflow.financial.application.ManualLine
import com.energyflow.financial.config.Roles
import com.energyflow.financial.domain.ledger.Side
import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.tags.Tag
import jakarta.validation.Valid
import jakarta.validation.constraints.NotBlank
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
import java.time.LocalDate
import java.util.UUID

data class ManualLineRequest(
    @field:NotBlank val account: String,
    @field:Pattern(regexp = "^[DC]$") val side: String,
    @field:Pattern(regexp = MONEY_PATTERN) val amount: String,
)

data class ManualEntryRequest(
    val entryDate: LocalDate?,
    @field:NotBlank @field:Size(max = 500) val description: String,
    @field:Size(min = 2, max = 50) @field:Valid val lines: List<ManualLineRequest>,
)

data class ReversalRequest(@field:NotBlank @field:Size(max = 500) val reason: String)

@RestController
@RequestMapping("/api/v1/financial")
@Tag(name = "Ledger")
class LedgerController(private val ledgerService: LedgerService, private val ledger: LedgerRepository, private val clock: Clock) {

    @GetMapping("/accounts")
    @PreAuthorize(Roles.READ)
    @Operation(summary = "Chart of accounts")
    fun accounts() = ledger.accounts()

    @GetMapping("/ledger/entries")
    @PreAuthorize(Roles.READ)
    fun entries(
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) from: LocalDate?,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) to: LocalDate?,
        @RequestParam sourceType: String?,
        @RequestParam page: Int?, @RequestParam size: Int?, @RequestParam sort: String?,
    ): PageResponse<JournalEntryDto> {
        val q = PageQuery.of(page, size, sort, mapOf("entryDate" to "e.entry_date", "postedAt" to "e.posted_at"), "entryDate,desc")
        val (rows, total) = ledger.listEntries(Caller.current().orgId, from, to, sourceType, q.orderBy, q.size, q.offset)
        return PageResponse(rows.map { JournalEntryDto.of(it) }, q.page, q.size, total)
    }

    @GetMapping("/ledger/entries/{id}")
    @PreAuthorize(Roles.READ)
    fun entry(@PathVariable id: UUID) = JournalEntryDto.of(ledgerService.get(Caller.current().orgId, id))

    @PostMapping("/ledger/entries")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Post a balanced manual journal entry (requires Idempotency-Key)")
    fun postManual(@Valid @RequestBody req: ManualEntryRequest) = JournalEntryDto.of(
        ledgerService.postManual(Caller.current(), req.entryDate, req.description, req.lines.map { ManualLine(it.account, Side.valueOf(it.side), BigDecimal(it.amount)) }),
    )

    @PostMapping("/ledger/entries/{id}/reversal")
    @PreAuthorize(Roles.WRITE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Reverse an entry with a new mirrored entry (ledger rows are immutable)")
    fun reverse(@PathVariable id: UUID, @Valid @RequestBody req: ReversalRequest) = JournalEntryDto.of(ledgerService.reverse(Caller.current(), id, req.reason))

    @GetMapping("/ledger/trial-balance")
    @PreAuthorize(Roles.READ)
    fun trialBalance(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) asOf: LocalDate?): Map<String, Any?> {
        val tb = ledgerService.trialBalance(Caller.current().orgId, asOf ?: LocalDate.now(clock))
        return mapOf(
            "asOf" to tb.asOf.toString(),
            "accounts" to tb.lines.map {
                mapOf("code" to it.code, "name" to it.name, "type" to it.type, "debits" to mm(it.debits), "credits" to mm(it.credits), "balance" to mm(it.debits - it.credits))
            },
            "totalDebits" to mm(tb.totalDebits), "totalCredits" to mm(tb.totalCredits), "balanced" to tb.balanced,
        )
    }
}
