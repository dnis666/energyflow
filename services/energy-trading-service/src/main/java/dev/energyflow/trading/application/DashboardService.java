package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.AnalyticsQueries;
import dev.energyflow.trading.adapter.persistence.AnalyticsQueries.ContractResultRow;
import dev.energyflow.trading.config.RulesProperties;
import dev.energyflow.trading.domain.calc.Profitability;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Competence;
import dev.energyflow.trading.shared.Decimals;
import dev.energyflow.trading.shared.security.CurrentUser;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Energy trading dashboard; every figure is aggregated in PostgreSQL from persisted data. */
@Service
public class DashboardService {

    private final AnalyticsQueries queries;
    private final AnalyticsService analytics;
    private final RulesProperties rules;
    private final TimeProvider time;
    private final Timer timer;

    public DashboardService(AnalyticsQueries queries, AnalyticsService analytics, RulesProperties rules, TimeProvider time,
                            MeterRegistry meters) {
        this.queries = queries;
        this.analytics = analytics;
        this.rules = rules;
        this.time = time;
        this.timer = Timer.builder("energyflow.dashboard.build").description("Energy dashboard build time")
                .publishPercentileHistogram().register(meters);
    }

    @Transactional(readOnly = true)
    public Dashboard build(CurrentUser user, String from, String to) {
        AnalyticsService.Range range = analytics.range(from, to);
        long start = System.nanoTime();
        UUID org = user.orgId();
        LocalDate f = range.fromDate();
        LocalDate t = range.toDate();

        List<MonthLine> months = queries.monthly(org, f, t).stream().map(m -> {
            BigDecimal revenue = Decimals.brl(m.revenueBrl());
            BigDecimal cost = Decimals.brl(m.acquisitionCostBrl());
            BigDecimal margin = Profitability.grossMargin(revenue, cost);
            return new MonthLine(Competence.format(m.month()), Decimals.mwh(m.purchasedMwh()), Decimals.mwh(m.committedSoldMwh()),
                    Decimals.mwh(m.consumedMwh()), Decimals.mwh(m.billableMwh()), Decimals.mwh(m.purchasedMwh().subtract(m.consumedMwh())),
                    revenue, cost, margin, Profitability.marginPct(margin, revenue), Decimals.brl(m.purchaseCostBrl()),
                    Decimals.brl(m.settlementCostBrl()));
        }).toList();

        List<PositionLine> positions = queries.positions(org, f, t).stream().map(p -> new PositionLine(p.submarket(),
                Decimals.mwh(p.purchasedMwh()), Decimals.mwh(p.soldMwh()), Decimals.mwh(p.purchasedMwh().subtract(p.soldMwh())),
                Decimals.brl(Decimals.zeroIfNull(p.exposureBrl())))).toList();

        List<ContractLine> results = queries.contractResults(org, f, t).stream().map(DashboardService::toLine).toList();
        int n = rules.dashboard().topN();
        Comparator<ContractLine> byMargin = Comparator.comparing(ContractLine::marginBrl);
        List<ContractLine> top = results.stream().sorted(byMargin.reversed().thenComparing(ContractLine::code)).limit(n).toList();
        List<ContractLine> bottom = results.stream().sorted(byMargin.thenComparing(ContractLine::code)).limit(n).toList();

        LocalDate today = time.today();
        List<ExpiringLine> expiring = queries.expiring(org, today, today.plusDays(rules.expiringWindowDays())).stream()
                .map(e -> new ExpiringLine(e.contractId(), e.code(), e.type(), e.counterpartyName(), e.submarket(),
                        e.endDate(), ChronoUnit.DAYS.between(today, e.endDate()), Decimals.mwh(e.monthlyVolumeMwh()),
                        Decimals.brl(e.priceBrlMwh()), e.renewed())).toList();

        var s = queries.deviationSummary(org, f, t);
        List<DeviationLine> topDeviations = queries.topDeviations(org, f, t, 10).stream().map(d -> new DeviationLine(
                d.contractId(), d.code(), d.counterpartyName(), Competence.format(d.competence()), Decimals.mwh(d.contractedMwh()),
                Decimals.mwh(d.consumedMwh()), Decimals.mwh(d.deviationMwh()), Decimals.percentOf(d.deviationMwh(), d.contractedMwh()),
                Decimals.mwh(d.outsideBandMwh()),
                d.pldBrlMwh() == null ? null : Profitability.settlementCost(d.outsideBandMwh(), d.pldBrlMwh()))).toList();
        Deviations deviations = new Deviations(s.measured(), s.aboveBand(), s.belowBand(), Decimals.mwh(s.aboveBandMwh()),
                Decimals.mwh(s.belowBandMwh()), Decimals.mwh(s.netDeviationMwh()), Decimals.brl(s.settlementCostBrl()), topDeviations);

        long elapsedNanos = System.nanoTime() - start;
        timer.record(elapsedNanos, java.util.concurrent.TimeUnit.NANOSECONDS);
        return new Dashboard(range.from().toString(), range.to().toString(), today, months, positions, top, bottom,
                expiring, deviations, new Meta(true, elapsedNanos / 1_000_000, rules.expiringWindowDays()));
    }

    private static ContractLine toLine(ContractResultRow r) {
        BigDecimal revenue = Decimals.brl(r.revenueBrl());
        BigDecimal cost = Decimals.brl(r.costBrl());
        BigDecimal margin = Profitability.grossMargin(revenue, cost);
        return new ContractLine(r.contractId(), r.code(), r.counterpartyName(), r.submarket(), r.status(),
                Decimals.mwh(r.billableMwh()), revenue, cost, margin, Profitability.marginPct(margin, revenue));
    }

    public record Dashboard(String from, String to, LocalDate referenceDate, List<MonthLine> months,
                            List<PositionLine> netPositionBySubmarket, List<ContractLine> topContracts,
                            List<ContractLine> bottomContracts, List<ExpiringLine> expiringContracts,
                            Deviations deviations, Meta meta) {
    }

    public record MonthLine(String competence, BigDecimal purchasedMwh, BigDecimal contractedSoldMwh,
                            BigDecimal consumedMwh, BigDecimal billableMwh, BigDecimal netPositionMwh,
                            BigDecimal revenueBrl, BigDecimal acquisitionCostBrl, BigDecimal grossMarginBrl,
                            BigDecimal grossMarginPct, BigDecimal purchaseCostBrl, BigDecimal settlementCostBrl) {
    }

    public record PositionLine(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal netMwh,
                               BigDecimal exposureBrl) {
    }

    public record ContractLine(UUID contractId, String code, String counterpartyName, Submarket submarket, String status,
                               BigDecimal billableMwh, BigDecimal revenueBrl, BigDecimal costBrl, BigDecimal marginBrl,
                               BigDecimal marginPct) {
    }

    public record ExpiringLine(UUID contractId, String code, String type, String counterpartyName, Submarket submarket,
                               LocalDate endDate, long daysToExpire, BigDecimal monthlyVolumeMwh,
                               BigDecimal priceBrlMwh, boolean renewalCreated) {
    }

    public record DeviationLine(UUID contractId, String code, String counterpartyName, String competence,
                                BigDecimal contractedMwh, BigDecimal consumedMwh, BigDecimal deviationMwh,
                                BigDecimal deviationPct, BigDecimal outsideBandMwh, BigDecimal settlementCostBrl) {
    }

    public record Deviations(long measurements, long aboveBand, long belowBand, BigDecimal aboveBandMwh,
                             BigDecimal belowBandMwh, BigDecimal netDeviationMwh, BigDecimal settlementCostBrl,
                             List<DeviationLine> top) {
    }

    public record Meta(boolean pldSimulated, long computeMillis, int expiringWindowDays) {
    }
}
