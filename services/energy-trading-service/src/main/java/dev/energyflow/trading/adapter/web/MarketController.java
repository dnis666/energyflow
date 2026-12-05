package dev.energyflow.trading.adapter.web;

import dev.energyflow.trading.adapter.persistence.AnalyticsQueries;
import dev.energyflow.trading.application.AnalyticsService;
import dev.energyflow.trading.domain.calc.MarketScenario;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import dev.energyflow.trading.shared.security.CurrentUserProvider;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/energy/market")
@Tag(name = "Market", description = "SIMULATED PLD prices and settlements (no CCEE integration) and stress scenarios")
public class MarketController {

    private final AnalyticsQueries queries;
    private final AnalyticsService analytics;
    private final CurrentUserProvider users;

    public MarketController(AnalyticsQueries queries, AnalyticsService analytics, CurrentUserProvider users) {
        this.queries = queries;
        this.analytics = analytics;
        this.users = users;
    }

    @GetMapping("/pld")
    @Operation(summary = "Simulated PLD by submarket/month (synthetic data, not CCEE)")
    public List<PldPoint> pld(@RequestParam(required = false) Submarket submarket,
                              @RequestParam(required = false) String from, @RequestParam(required = false) String to) {
        users.get();
        var range = analytics.range(from, to);
        return queries.pldPrices(submarket, range.fromDate(), range.toDate()).stream()
                .map(p -> new PldPoint(p.submarket(), Competence.format(p.competence()), Decimals.brl(p.priceBrlMwh()), p.simulated()))
                .toList();
    }

    @GetMapping("/settlements")
    @Operation(summary = "Simulated monthly spot settlements of the net position (synthetic data)")
    public List<SettlementPoint> settlements(@RequestParam(required = false) Submarket submarket,
                                             @RequestParam(required = false) String from,
                                             @RequestParam(required = false) String to) {
        var range = analytics.range(from, to);
        return queries.settlements(users.get().orgId(), submarket, range.fromDate(), range.toDate()).stream()
                .map(s -> new SettlementPoint(Competence.format(s.competence()), s.submarket(), Decimals.mwh(s.purchasedMwh()),
                        Decimals.mwh(s.soldMwh()), Decimals.mwh(s.netPositionMwh()), Decimals.brl(s.pldBrlMwh()),
                        Decimals.brl(s.amountBrl()), s.direction(), s.settledAt(), true))
                .toList();
    }

    @PostMapping("/scenarios")
    @Operation(summary = "Stress the month position with PLD and sold-volume shocks; returns exposure impact")
    public MarketScenario.Result scenario(@Valid @RequestBody AnalyticsService.ScenarioRequest body) {
        return analytics.scenario(users.get(), body);
    }

    public record PldPoint(Submarket submarket, String competence, BigDecimal priceBrlMwh, boolean simulated) {
    }

    public record SettlementPoint(String competence, Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh,
                                  BigDecimal netPositionMwh, BigDecimal pldBrlMwh, BigDecimal amountBrl, String direction,
                                  Instant settledAt, boolean simulated) {
    }
}
