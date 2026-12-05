package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.AnalyticsQueries;
import dev.energyflow.trading.adapter.persistence.AnalyticsQueries.MonthPositionRow;
import dev.energyflow.trading.adapter.persistence.AnalyticsQueries.SeriesRow;
import dev.energyflow.trading.adapter.persistence.ContractEntity;
import dev.energyflow.trading.adapter.persistence.ContractRepository;
import dev.energyflow.trading.adapter.persistence.MeasurementEntity;
import dev.energyflow.trading.adapter.persistence.MeasurementRepository;
import dev.energyflow.trading.config.RulesProperties;
import dev.energyflow.trading.domain.calc.AnomalyDetector;
import dev.energyflow.trading.domain.calc.ConsumptionTrend;
import dev.energyflow.trading.domain.calc.MarketScenario;
import dev.energyflow.trading.domain.calc.Profitability;
import dev.energyflow.trading.domain.model.ContractType;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import dev.energyflow.trading.shared.error.BadRequestException;
import dev.energyflow.trading.shared.error.BusinessRuleException;
import dev.energyflow.trading.shared.error.NotFoundException;
import dev.energyflow.trading.shared.security.CurrentUser;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class AnalyticsService {

    private final AnalyticsQueries queries;
    private final ContractRepository contracts;
    private final MeasurementRepository measurements;
    private final RulesProperties rules;
    private final TimeProvider time;

    public AnalyticsService(AnalyticsQueries queries, ContractRepository contracts, MeasurementRepository measurements,
                            RulesProperties rules, TimeProvider time) {
        this.queries = queries;
        this.contracts = contracts;
        this.measurements = measurements;
        this.rules = rules;
        this.time = time;
    }

    /** Validates a from/to month range against the configured maximum. */
    public Range range(String from, String to) {
        YearMonth lastClosed = time.currentMonth().minusMonths(1);
        YearMonth t = to == null ? lastClosed : Competence.parse(to, "to");
        YearMonth f = from == null ? t.minusMonths(11) : Competence.parse(from, "from");
        if (f.isAfter(t)) {
            throw new BadRequestException("from must not be after to");
        }
        if (f.plusMonths(rules.dashboard().maxRangeMonths()).isBefore(t.plusMonths(1))) {
            throw new BadRequestException("Range longer than " + rules.dashboard().maxRangeMonths() + " months");
        }
        return new Range(f, t);
    }

    public ExposureView exposure(CurrentUser user, String competence) {
        YearMonth ym = competence == null ? time.currentMonth() : Competence.parse(competence, "competence");
        List<MonthPositionRow> rows = queries.monthPosition(user.orgId(), ym.atDay(1));
        List<ExposureLine> lines = new ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;
        for (MonthPositionRow r : rows) {
            BigDecimal net = Decimals.mwh(r.purchasedMwh().subtract(r.soldMwh()));
            BigDecimal exposure = r.pldBrlMwh() == null ? null : Profitability.exposure(r.purchasedMwh(), r.soldMwh(), r.pldBrlMwh());
            lines.add(new ExposureLine(r.submarket(), Decimals.mwh(r.purchasedMwh()), Decimals.mwh(r.soldMwh()), net,
                    Decimals.brl(r.pldBrlMwh()), exposure, net.signum() >= 0 ? "LONG" : "SHORT"));
            total = total.add(exposure == null ? BigDecimal.ZERO : exposure);
        }
        return new ExposureView(ym.toString(), lines, Decimals.brl(total), true);
    }

    public MarketScenario.Result scenario(CurrentUser user, ScenarioRequest req) {
        YearMonth ym = req.competence() == null ? time.currentMonth() : Competence.parse(req.competence(), "competence");
        List<MarketScenario.Position> positions = queries.monthPosition(user.orgId(), ym.atDay(1)).stream()
                .filter(r -> r.pldBrlMwh() != null)
                .map(r -> new MarketScenario.Position(r.submarket(), r.purchasedMwh(), r.soldMwh(), r.pldBrlMwh()))
                .toList();
        if (positions.isEmpty()) {
            throw new BusinessRuleException("No simulated PLD available for " + ym);
        }
        return MarketScenario.simulate(positions, req.pldShockPct(), req.volumeShockPct());
    }

    public PortfolioView portfolio(CurrentUser user, Range range) {
        var monthly = queries.monthly(user.orgId(), range.fromDate(), range.toDate());
        BigDecimal revenue = monthly.stream().map(AnalyticsQueries.MonthRow::revenueBrl).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal purchaseCost = monthly.stream().map(AnalyticsQueries.MonthRow::purchaseCostBrl).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal spot = queries.positions(user.orgId(), range.fromDate(), range.toDate()).stream()
                .map(p -> Decimals.zeroIfNull(p.exposureBrl())).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new PortfolioView(range.from().toString(), range.to().toString(),
                Profitability.portfolio(revenue, purchaseCost, spot));
    }

    public ContractProfitabilityView contractProfitability(UUID contractId, CurrentUser user, Range range) {
        ContractEntity c = contracts.findByIdAndOrgId(contractId, user.orgId())
                .orElseThrow(() -> new NotFoundException("Contract", contractId));
        if (c.getType() != ContractType.SALE) {
            throw new BusinessRuleException("Profitability is computed for SALE contracts");
        }
        List<MeasurementEntity> ms = measurements.findByOrgIdAndContractIdOrderByCompetence(user.orgId(), c.getId())
                .stream().filter(m -> !m.getCompetence().isBefore(range.fromDate()) && !m.getCompetence().isAfter(range.toDate()))
                .toList();
        Map<LocalDate, List<Profitability.VolumePrice>> purchases = queries
                .purchasesInForce(user.orgId(), c.getSubmarket(), range.fromDate(), range.toDate()).stream()
                .collect(Collectors.groupingBy(AnalyticsQueries.PurchaseRow::month,
                        Collectors.mapping(p -> new Profitability.VolumePrice(p.volumeMwh(), p.priceBrlMwh()), Collectors.toList())));
        Map<LocalDate, BigDecimal> pld = queries.pld(c.getSubmarket(), range.fromDate(), range.toDate());
        List<ProfitLine> lines = new ArrayList<>();
        BigDecimal rev = BigDecimal.ZERO, cost = BigDecimal.ZERO, settlement = BigDecimal.ZERO;
        boolean complete = true;
        for (MeasurementEntity m : ms) {
            BigDecimal wapp = Profitability.weightedAveragePrice(purchases.getOrDefault(m.getCompetence(), List.of()));
            BigDecimal p = pld.get(m.getCompetence());
            BigDecimal r = Profitability.revenue(m.getBillableMwh(), m.getPriceBrlMwh());
            BigDecimal s = p == null ? BigDecimal.ZERO.setScale(2) : Profitability.settlementCost(m.getOutsideBandMwh(), p);
            rev = rev.add(r);
            settlement = settlement.add(s);
            if (wapp == null && p == null) {
                complete = false;
                lines.add(new ProfitLine(Competence.format(m.getCompetence()), m.getBillableMwh(), m.getPriceBrlMwh(), null,
                        "UNAVAILABLE", r, null, null, null, s));
                continue;
            }
            BigDecimal k = Profitability.acquisitionCost(m.getBillableMwh(), wapp, p);
            BigDecimal margin = Profitability.grossMargin(r, k);
            lines.add(new ProfitLine(Competence.format(m.getCompetence()), m.getBillableMwh(), m.getPriceBrlMwh(),
                    Decimals.brl(wapp != null ? wapp : p), wapp == null ? "PLD" : "WAPP", r, k, margin,
                    Profitability.marginPct(margin, r), s));
            cost = cost.add(k);
        }
        BigDecimal revenueWithCost = lines.stream().filter(l -> l.costBrl() != null).map(ProfitLine::revenueBrl)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal margin = Profitability.grossMargin(revenueWithCost, cost);
        return new ContractProfitabilityView(c.getId(), c.getCode(), range.from().toString(), range.to().toString(),
                Decimals.brl(rev), Decimals.brl(cost), margin, Profitability.marginPct(margin, revenueWithCost),
                Decimals.brl(settlement), complete, lines);
    }

    public List<OverconsumptionRisk> overconsumptionRisk(CurrentUser user) {
        int lookback = rules.overconsumption().lookbackMonths();
        YearMonth last = time.currentMonth().minusMonths(1);
        List<SeriesRow> rows = queries.consumptionSeries(user.orgId(), true, last.minusMonths(lookback - 1L).atDay(1), last.atDay(1));
        List<OverconsumptionRisk> out = new ArrayList<>();
        for (List<SeriesRow> series : byContract(rows).values()) {
            SeriesRow head = series.get(0);
            ConsumptionTrend.project(series.stream().map(SeriesRow::consumedMwh).toList(),
                    rules.overconsumption().minMonths(), head.monthlyVolumeMwh(), head.flexibilityPct())
                    .filter(ConsumptionTrend.Projection::likelyToExceed)
                    .ifPresent(p -> out.add(new OverconsumptionRisk(head.contractId(), head.code(), head.customerId(),
                            head.counterpartyName(), Decimals.mwh(head.monthlyVolumeMwh()), p.upperLimitMwh(),
                            p.projectedMwh(), p.projectedPctOfContracted(), p.slopeMwhPerMonth(), series.size(),
                            Decimals.mwh(series.get(series.size() - 1).consumedMwh()))));
        }
        out.sort((a, b) -> b.projectedPctOfContracted().compareTo(a.projectedPctOfContracted()));
        return out;
    }

    public List<AnomalyView> anomalies(CurrentUser user, Range range) {
        List<SeriesRow> rows = queries.consumptionSeries(user.orgId(), false, LocalDate.of(1900, 1, 1), range.toDate());
        List<AnomalyView> out = new ArrayList<>();
        for (List<SeriesRow> series : byContract(rows).values()) {
            List<BigDecimal> z = AnomalyDetector.zScores(series.stream().map(SeriesRow::consumedMwh).toList(),
                    rules.anomaly().minHistoryMonths());
            for (int i = 0; i < series.size(); i++) {
                SeriesRow r = series.get(i);
                if (!r.competence().isBefore(range.fromDate()) && AnomalyDetector.isAnomaly(z.get(i), rules.anomaly().zScoreThreshold())) {
                    out.add(new AnomalyView(r.contractId(), r.code(), r.counterpartyName(), Competence.format(r.competence()),
                            Decimals.mwh(r.consumedMwh()), Decimals.mwh(r.contractedMwh()), z.get(i)));
                }
            }
        }
        out.sort((a, b) -> b.zScore().abs().compareTo(a.zScore().abs()));
        return out;
    }

    /** z-score per measurement of one contract (null when history is too short). */
    public List<BigDecimal> zScores(List<MeasurementEntity> history) {
        return AnomalyDetector.zScores(history.stream().map(MeasurementEntity::getConsumedMwh).toList(),
                rules.anomaly().minHistoryMonths());
    }

    public BigDecimal anomalyThreshold() {
        return rules.anomaly().zScoreThreshold();
    }

    private static Map<UUID, List<SeriesRow>> byContract(List<SeriesRow> rows) {
        Map<UUID, List<SeriesRow>> map = new LinkedHashMap<>();
        for (SeriesRow r : rows) {
            map.computeIfAbsent(r.contractId(), k -> new ArrayList<>()).add(r);
        }
        return map;
    }

    public record Range(YearMonth from, YearMonth to) {
        public LocalDate fromDate() {
            return from.atDay(1);
        }

        public LocalDate toDate() {
            return to.atDay(1);
        }
    }

    public record ScenarioRequest(
            @Pattern(regexp = "^\\d{4}-(0[1-9]|1[0-2])$", message = "must be YYYY-MM") String competence,
            @NotNull @DecimalMin("-100.00") @DecimalMax("500.00") BigDecimal pldShockPct,
            @NotNull @DecimalMin("-100.00") @DecimalMax("500.00") BigDecimal volumeShockPct) {
    }

    public record ExposureLine(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal netMwh,
                               BigDecimal pldBrlMwh, BigDecimal exposureBrl, String position) {
    }

    public record ExposureView(String competence, List<ExposureLine> submarkets, BigDecimal totalExposureBrl,
                               boolean pldSimulated) {
    }

    public record PortfolioView(String from, String to, Profitability.PortfolioResult result) {
    }

    public record ProfitLine(String competence, BigDecimal billableMwh, BigDecimal priceBrlMwh, BigDecimal unitCostBrlMwh,
                             String costBasis, BigDecimal revenueBrl, BigDecimal costBrl, BigDecimal marginBrl,
                             BigDecimal marginPct, BigDecimal settlementCostBrl) {
    }

    public record ContractProfitabilityView(UUID contractId, String code, String from, String to, BigDecimal revenueBrl,
                                            BigDecimal costBrl, BigDecimal marginBrl, BigDecimal marginPct,
                                            BigDecimal settlementCostBrl, boolean costComplete,
                                            List<ProfitLine> months) {
    }

    public record OverconsumptionRisk(UUID contractId, String code, UUID customerId, String customerName,
                                      BigDecimal contractedMwh, BigDecimal upperLimitMwh, BigDecimal projectedMwh,
                                      BigDecimal projectedPctOfContracted, BigDecimal trendMwhPerMonth,
                                      int monthsAnalysed, BigDecimal lastConsumedMwh) {
    }

    public record AnomalyView(UUID contractId, String code, String customerName, String competence,
                              BigDecimal consumedMwh, BigDecimal contractedMwh, BigDecimal zScore) {
    }
}
