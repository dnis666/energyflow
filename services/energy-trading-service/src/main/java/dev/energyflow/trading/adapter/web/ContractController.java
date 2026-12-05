package dev.energyflow.trading.adapter.web;

import dev.energyflow.trading.adapter.persistence.MeasurementEntity;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.AuditResponse;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.ConsumptionPoint;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.ContractResponse;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.ContractSummary;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.MeasurementResponse;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.PriceAdjustmentResponse;
import dev.energyflow.trading.adapter.web.dto.ContractDtos.RevisionResponse;
import dev.energyflow.trading.application.AnalyticsService;
import dev.energyflow.trading.application.ContractCommands;
import dev.energyflow.trading.application.ContractService;
import dev.energyflow.trading.application.MeasurementService;
import dev.energyflow.trading.domain.calc.AnomalyDetector;
import dev.energyflow.trading.domain.model.ContractStatus;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import dev.energyflow.trading.shared.security.CurrentUserProvider;
import dev.energyflow.trading.shared.web.PageRequests;
import dev.energyflow.trading.shared.web.PageResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/energy/contracts")
@Tag(name = "Contracts", description = "Sale/purchase contract lifecycle, negotiation and consumption")
public class ContractController {

    private static final Map<String, String> SORTABLE = Map.of("code", "code", "startDate", "startDate", "endDate", "endDate",
            "status", "status", "counterpartyName", "counterpartyName", "monthlyVolumeMwh", "monthlyVolumeMwh",
            "priceBrlMwh", "priceBrlMwh", "createdAt", "createdAt");

    private final ContractService contracts;
    private final MeasurementService measurements;
    private final AnalyticsService analytics;
    private final CurrentUserProvider users;

    public ContractController(ContractService contracts, MeasurementService measurements, AnalyticsService analytics,
                              CurrentUserProvider users) {
        this.contracts = contracts;
        this.measurements = measurements;
        this.analytics = analytics;
        this.users = users;
    }

    @GetMapping
    @Operation(summary = "List contracts of the caller's organization")
    public PageResponse<ContractSummary> list(@RequestParam(required = false) ContractStatus status,
                                              @RequestParam(required = false) ContractType type,
                                              @RequestParam(required = false) Submarket submarket,
                                              @RequestParam(required = false) UUID customerId,
                                              @RequestParam(required = false) UUID supplierId,
                                              @RequestParam(required = false) String q,
                                              @RequestParam(defaultValue = "0") int page,
                                              @RequestParam(defaultValue = "20") int size,
                                              @RequestParam(required = false) String sort) {
        var pageable = PageRequests.of(page, size, sort, SORTABLE, Sort.by("code"));
        return PageResponse.of(contracts.search(users.get(), status, type, submarket, customerId, supplierId, q, pageable),
                ContractSummary::of);
    }

    @GetMapping("/{id}")
    public ContractResponse get(@PathVariable UUID id) {
        return ContractResponse.of(contracts.get(id, users.get()));
    }

    @PostMapping
    @Operation(summary = "Create a DRAFT contract (SALE needs customerId, PURCHASE needs supplierId)")
    @ApiResponse(responseCode = "201", description = "Contract created in DRAFT",
            content = @Content(schema = @Schema(implementation = ContractResponse.class)))
    public ResponseEntity<ContractResponse> create(@Valid @RequestBody ContractCommands.Create body) {
        var c = contracts.create(body, users.get());
        return ResponseEntity.created(URI.create("/api/v1/energy/contracts/" + c.getId())).body(ContractResponse.of(c));
    }

    @PutMapping("/{id}/terms")
    @Operation(summary = "New proposal version (DRAFT/PENDING_APPROVAL) or amendment (APPROVED/ACTIVE)")
    public ContractResponse changeTerms(@PathVariable UUID id, @Valid @RequestBody ContractCommands.Terms body) {
        return ContractResponse.of(contracts.changeTerms(id, body, users.get()));
    }

    @PostMapping("/{id}/submit")
    public ContractResponse submit(@PathVariable UUID id) {
        return ContractResponse.of(contracts.submit(id, users.get()));
    }

    @PostMapping("/{id}/approve")
    @Operation(summary = "Approve (four-eyes; above the threshold EXECUTIVE/ADMIN only). Activates when supply already started")
    public ContractResponse approve(@PathVariable UUID id) {
        return ContractResponse.of(contracts.approve(id, users.get()));
    }

    @PostMapping("/{id}/reject")
    public ContractResponse reject(@PathVariable UUID id, @Valid @RequestBody ContractCommands.Reason body) {
        return ContractResponse.of(contracts.reject(id, body.reason(), users.get()));
    }

    @PostMapping("/{id}/terminate")
    public ContractResponse terminate(@PathVariable UUID id, @Valid @RequestBody ContractCommands.Reason body) {
        return ContractResponse.of(contracts.terminate(id, body.reason(), users.get()));
    }

    @PostMapping("/{id}/renew")
    @Operation(summary = "Create a linked DRAFT renewal starting the day after the current end date")
    public ResponseEntity<ContractResponse> renew(@PathVariable UUID id,
                                                  @Valid @RequestBody(required = false) ContractCommands.Renew body) {
        var r = contracts.renew(id, body, users.get());
        return ResponseEntity.created(URI.create("/api/v1/energy/contracts/" + r.getId())).body(ContractResponse.of(r));
    }

    @GetMapping("/{id}/price-adjustment")
    @Operation(summary = "Preview the annual IPCA (simulated index) adjustment for the current month")
    public PriceAdjustmentResponse previewAdjustment(@PathVariable UUID id) {
        return PriceAdjustmentResponse.of(contracts.previewAdjustment(id, users.get()));
    }

    @PostMapping("/{id}/price-adjustment")
    public ContractResponse applyAdjustment(@PathVariable UUID id) {
        return ContractResponse.of(contracts.applyAdjustment(id, users.get()));
    }

    @GetMapping("/{id}/revisions")
    public List<RevisionResponse> revisions(@PathVariable UUID id) {
        return contracts.revisions(id, users.get()).stream().map(RevisionResponse::of).toList();
    }

    @GetMapping("/{id}/audit")
    public List<AuditResponse> audit(@PathVariable UUID id) {
        return contracts.auditLog(id, users.get()).stream().map(AuditResponse::of).toList();
    }

    @GetMapping("/{id}/consumption")
    @Operation(summary = "Monthly contracted vs consumed history with deviation and anomaly flag (z-score)")
    public List<ConsumptionPoint> consumption(@PathVariable UUID id) {
        List<MeasurementEntity> history = measurements.history(id, users.get());
        List<BigDecimal> z = analytics.zScores(history);
        List<ConsumptionPoint> out = new ArrayList<>(history.size());
        for (int i = 0; i < history.size(); i++) {
            MeasurementEntity m = history.get(i);
            out.add(new ConsumptionPoint(Competence.format(m.getCompetence()), Decimals.mwh(m.getContractedMwh()),
                    Decimals.mwh(m.getConsumedMwh()), Decimals.mwh(m.getBillableMwh()), Decimals.mwh(m.getMinMwh()),
                    Decimals.mwh(m.getMaxMwh()), Decimals.mwh(m.getDeviationMwh()),
                    Decimals.percentOf(m.getDeviationMwh(), m.getContractedMwh()), Decimals.mwh(m.getOutsideBandMwh()),
                    z.get(i), AnomalyDetector.isAnomaly(z.get(i), analytics.anomalyThreshold())));
        }
        return out;
    }

    @PostMapping("/{id}/measurements")
    @Operation(summary = "Record a closed monthly measurement; publishes energy.consumption.measured.v1. "
            + "Replay with the same value returns 200 with the original; a different value returns 409")
    @ApiResponse(responseCode = "201", description = "Measurement recorded",
            content = @Content(schema = @Schema(implementation = MeasurementResponse.class)))
    @ApiResponse(responseCode = "200", description = "Idempotent replay with the same value; returns the original",
            content = @Content(schema = @Schema(implementation = MeasurementResponse.class)))
    public ResponseEntity<MeasurementResponse> measure(@PathVariable UUID id,
                                                       @Valid @RequestBody MeasurementService.NewMeasurement body) {
        var recorded = measurements.record(id, body, users.get());
        var response = MeasurementResponse.of(recorded.measurement());
        return recorded.created()
                ? ResponseEntity.created(URI.create("/api/v1/energy/contracts/" + id + "/measurements/" + response.id())).body(response)
                : ResponseEntity.ok(response);
    }

    @GetMapping("/{id}/profitability")
    @Operation(summary = "Revenue, acquisition cost (WAPP or PLD fallback), gross margin and settlement cost per month")
    public AnalyticsService.ContractProfitabilityView profitability(@PathVariable UUID id,
                                                                     @RequestParam(required = false) String from,
                                                                     @RequestParam(required = false) String to) {
        return analytics.contractProfitability(id, users.get(), analytics.range(from, to));
    }
}
