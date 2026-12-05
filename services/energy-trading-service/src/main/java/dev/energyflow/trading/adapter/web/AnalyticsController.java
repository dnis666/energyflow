package dev.energyflow.trading.adapter.web;

import dev.energyflow.trading.adapter.web.dto.ContractDtos.MeasurementResponse;
import dev.energyflow.trading.application.AnalyticsService;
import dev.energyflow.trading.application.DashboardService;
import dev.energyflow.trading.application.MeasurementService;
import dev.energyflow.trading.shared.security.CurrentUserProvider;
import dev.energyflow.trading.shared.web.PageRequests;
import dev.energyflow.trading.shared.web.PageResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/energy")
@Tag(name = "Analytics", description = "Dashboard, exposure, profitability, over-consumption risk and anomalies")
public class AnalyticsController {

    private final DashboardService dashboard;
    private final AnalyticsService analytics;
    private final MeasurementService measurements;
    private final CurrentUserProvider users;

    public AnalyticsController(DashboardService dashboard, AnalyticsService analytics, MeasurementService measurements,
                               CurrentUserProvider users) {
        this.dashboard = dashboard;
        this.analytics = analytics;
        this.measurements = measurements;
        this.users = users;
    }

    @GetMapping("/dashboard")
    @Operation(summary = "Energy trading dashboard for a month range (default: last 12 closed months)")
    public DashboardService.Dashboard dashboard(@RequestParam(required = false) String from,
                                                @RequestParam(required = false) String to) {
        return dashboard.build(users.get(), from, to);
    }

    @GetMapping("/analytics/exposure")
    @Operation(summary = "Financial exposure per submarket for a month: (purchased - sold) x PLD (simulated)")
    public AnalyticsService.ExposureView exposure(@RequestParam(required = false) String competence) {
        return analytics.exposure(users.get(), competence);
    }

    @GetMapping("/analytics/portfolio")
    @Operation(summary = "Portfolio profitability: sales revenue - purchase cost + spot settlement of the net position")
    public AnalyticsService.PortfolioView portfolio(@RequestParam(required = false) String from,
                                                    @RequestParam(required = false) String to) {
        return analytics.portfolio(users.get(), analytics.range(from, to));
    }

    @GetMapping("/analytics/overconsumption-risk")
    @Operation(summary = "Active sale contracts whose consumption trend projects above the flexibility band next month")
    public List<AnalyticsService.OverconsumptionRisk> overconsumption() {
        return analytics.overconsumptionRisk(users.get());
    }

    @GetMapping("/analytics/anomalies")
    @Operation(summary = "Measurements whose consumption z-score versus the contract's own history exceeds the threshold")
    public List<AnalyticsService.AnomalyView> anomalies(@RequestParam(required = false) String from,
                                                        @RequestParam(required = false) String to) {
        return analytics.anomalies(users.get(), analytics.range(from, to));
    }

    @GetMapping("/measurements")
    public PageResponse<MeasurementResponse> measurements(@RequestParam(required = false) String from,
                                                          @RequestParam(required = false) String to,
                                                          @RequestParam(required = false) UUID contractId,
                                                          @RequestParam(defaultValue = "0") int page,
                                                          @RequestParam(defaultValue = "20") int size,
                                                          @RequestParam(required = false) String sort) {
        var range = analytics.range(from, to);
        var p = PageRequests.of(page, size, sort, Map.of("competence", "competence", "consumedMwh", "consumedMwh",
                "deviationMwh", "deviationMwh"), Sort.by(Sort.Direction.DESC, "competence").and(Sort.by("id")));
        return PageResponse.of(measurements.search(users.get(), range.from(), range.to(), contractId, p),
                MeasurementResponse::of);
    }
}
