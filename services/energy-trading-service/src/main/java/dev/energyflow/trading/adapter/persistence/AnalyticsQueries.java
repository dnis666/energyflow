package dev.energyflow.trading.adapter.persistence;

import dev.energyflow.trading.domain.model.Submarket;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Read-side SQL for dashboards and analytics. Aggregations run in PostgreSQL; every query is scoped by org_id.
 * Formulas mirror {@code domain.calc.Profitability} (see README "Formulas").
 */
@Repository
public class AnalyticsQueries {

    /** A contract delivers energy in month m. APPROVED counts for forward months; terminated ones stop after termination. */
    static final String IN_FORCE = """
            c.start_date <= mo.m AND c.end_date >= mo.m
            AND c.status IN ('APPROVED','ACTIVE','EXPIRED','TERMINATED')
            AND (c.terminated_at IS NULL OR c.terminated_at >= mo.m)
            """;

    private static final String MONTHS = "months AS (SELECT generate_series(CAST(:from AS date), CAST(:to AS date), interval '1 month')::date AS m)";

    private static final String PURCHASES = """
            purchases AS (
              SELECT mo.m, c.submarket, SUM(c.monthly_volume_mwh) AS vol, SUM(c.monthly_volume_mwh * c.price_brl_mwh) AS cost
              FROM months mo JOIN contracts c ON c.org_id = :org AND c.type = 'PURCHASE' AND %s
              GROUP BY mo.m, c.submarket)
            """.formatted(IN_FORCE);

    /** Unit acquisition cost of energy sold: WAPP of the submarket/month, falling back to PLD. */
    private static final String UNIT_COST = "COALESCE(ROUND(p.cost / NULLIF(p.vol, 0), 6), pld.price_brl_mwh)";

    private final NamedParameterJdbcTemplate jdbc;

    public AnalyticsQueries(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static MapSqlParameterSource params(UUID org, LocalDate from, LocalDate to) {
        return new MapSqlParameterSource().addValue("org", org).addValue("from", from).addValue("to", to);
    }

    public List<MonthRow> monthly(UUID org, LocalDate from, LocalDate to) {
        String sql = "WITH " + MONTHS + ", " + PURCHASES + """
                , committed AS (
                  SELECT mo.m, SUM(c.monthly_volume_mwh) AS vol
                  FROM months mo JOIN contracts c ON c.org_id = :org AND c.type = 'SALE' AND %s
                  GROUP BY mo.m),
                sales AS (
                  SELECT cm.competence AS m, SUM(cm.consumed_mwh) AS consumed, SUM(cm.billable_mwh) AS billable,
                         SUM(cm.billable_mwh * cm.price_brl_mwh) AS revenue,
                         SUM(cm.billable_mwh * %s) AS acq_cost,
                         SUM(cm.outside_band_mwh * pld.price_brl_mwh) AS settlement
                  FROM consumption_measurements cm
                  LEFT JOIN purchases p ON p.m = cm.competence AND p.submarket = cm.submarket
                  LEFT JOIN pld_prices pld ON pld.submarket = cm.submarket AND pld.competence = cm.competence
                  WHERE cm.org_id = :org AND cm.competence BETWEEN :from AND :to
                  GROUP BY cm.competence)
                SELECT mo.m, COALESCE(pa.vol, 0) AS purchased, COALESCE(pa.cost, 0) AS purchase_cost,
                       COALESCE(co.vol, 0) AS committed, COALESCE(s.consumed, 0) AS consumed,
                       COALESCE(s.billable, 0) AS billable, COALESCE(s.revenue, 0) AS revenue,
                       COALESCE(s.acq_cost, 0) AS acq_cost, COALESCE(s.settlement, 0) AS settlement
                FROM months mo
                LEFT JOIN (SELECT m, SUM(vol) AS vol, SUM(cost) AS cost FROM purchases GROUP BY m) pa ON pa.m = mo.m
                LEFT JOIN committed co ON co.m = mo.m
                LEFT JOIN sales s ON s.m = mo.m
                ORDER BY mo.m
                """.formatted(IN_FORCE, UNIT_COST);
        return jdbc.query(sql, params(org, from, to), (rs, i) -> new MonthRow(rs.getObject("m", LocalDate.class),
                rs.getBigDecimal("purchased"), rs.getBigDecimal("purchase_cost"), rs.getBigDecimal("committed"),
                rs.getBigDecimal("consumed"), rs.getBigDecimal("billable"), rs.getBigDecimal("revenue"),
                rs.getBigDecimal("acq_cost"), rs.getBigDecimal("settlement")));
    }

    public List<PositionRow> positions(UUID org, LocalDate from, LocalDate to) {
        String sql = "WITH " + MONTHS + ", " + PURCHASES + """
                , sold AS (
                  SELECT competence AS m, submarket, SUM(consumed_mwh) AS vol FROM consumption_measurements
                  WHERE org_id = :org AND competence BETWEEN :from AND :to GROUP BY competence, submarket),
                grid AS (SELECT m, submarket FROM purchases UNION SELECT m, submarket FROM sold)
                SELECT g.submarket, SUM(COALESCE(p.vol, 0)) AS purchased, SUM(COALESCE(s.vol, 0)) AS sold,
                       SUM((COALESCE(p.vol, 0) - COALESCE(s.vol, 0)) * pld.price_brl_mwh) AS exposure
                FROM grid g
                LEFT JOIN purchases p ON p.m = g.m AND p.submarket = g.submarket
                LEFT JOIN sold s ON s.m = g.m AND s.submarket = g.submarket
                LEFT JOIN pld_prices pld ON pld.submarket = g.submarket AND pld.competence = g.m
                GROUP BY g.submarket ORDER BY g.submarket
                """;
        return jdbc.query(sql, params(org, from, to), (rs, i) -> new PositionRow(Submarket.valueOf(rs.getString(1)),
                rs.getBigDecimal(2), rs.getBigDecimal(3), rs.getBigDecimal(4)));
    }

    public List<ContractResultRow> contractResults(UUID org, LocalDate from, LocalDate to) {
        String sql = "WITH " + MONTHS + ", " + PURCHASES + """
                SELECT c.id, c.code, c.counterparty_name, c.submarket, c.status,
                       SUM(cm.billable_mwh) AS billable,
                       SUM(cm.billable_mwh * cm.price_brl_mwh) AS revenue,
                       SUM(cm.billable_mwh * %s) AS cost
                FROM consumption_measurements cm
                JOIN contracts c ON c.id = cm.contract_id
                LEFT JOIN purchases p ON p.m = cm.competence AND p.submarket = cm.submarket
                LEFT JOIN pld_prices pld ON pld.submarket = cm.submarket AND pld.competence = cm.competence
                WHERE cm.org_id = :org AND cm.competence BETWEEN :from AND :to
                GROUP BY c.id, c.code, c.counterparty_name, c.submarket, c.status
                """.formatted(UNIT_COST);
        return jdbc.query(sql, params(org, from, to), (rs, i) -> new ContractResultRow(rs.getObject(1, UUID.class),
                rs.getString(2), rs.getString(3), Submarket.valueOf(rs.getString(4)), rs.getString(5),
                rs.getBigDecimal(6), rs.getBigDecimal(7), rs.getBigDecimal(8)));
    }

    public List<ExpiringRow> expiring(UUID org, LocalDate today, LocalDate until) {
        String sql = """
                SELECT c.id, c.code, c.type, c.counterparty_name, c.submarket, c.end_date, c.monthly_volume_mwh,
                       c.price_brl_mwh, EXISTS (SELECT 1 FROM contracts r WHERE r.org_id = c.org_id AND r.renewal_of_id = c.id) AS renewed
                FROM contracts c
                WHERE c.org_id = :org AND c.status = 'ACTIVE' AND c.end_date BETWEEN :from AND :to
                ORDER BY c.end_date, c.code
                """;
        return jdbc.query(sql, params(org, today, until), (rs, i) -> new ExpiringRow(rs.getObject(1, UUID.class),
                rs.getString(2), rs.getString(3), rs.getString(4), Submarket.valueOf(rs.getString(5)),
                rs.getObject(6, LocalDate.class), rs.getBigDecimal(7), rs.getBigDecimal(8), rs.getBoolean(9)));
    }

    public DeviationSummaryRow deviationSummary(UUID org, LocalDate from, LocalDate to) {
        String sql = """
                SELECT COUNT(*) AS measured,
                       COUNT(*) FILTER (WHERE cm.outside_band_mwh > 0) AS above,
                       COUNT(*) FILTER (WHERE cm.outside_band_mwh < 0) AS below,
                       COALESCE(SUM(cm.outside_band_mwh) FILTER (WHERE cm.outside_band_mwh > 0), 0) AS above_mwh,
                       COALESCE(SUM(cm.outside_band_mwh) FILTER (WHERE cm.outside_band_mwh < 0), 0) AS below_mwh,
                       COALESCE(SUM(cm.deviation_mwh), 0) AS deviation_mwh,
                       COALESCE(SUM(cm.outside_band_mwh * pld.price_brl_mwh), 0) AS settlement
                FROM consumption_measurements cm
                LEFT JOIN pld_prices pld ON pld.submarket = cm.submarket AND pld.competence = cm.competence
                WHERE cm.org_id = :org AND cm.competence BETWEEN :from AND :to
                """;
        return jdbc.queryForObject(sql, params(org, from, to), (rs, i) -> new DeviationSummaryRow(rs.getLong(1),
                rs.getLong(2), rs.getLong(3), rs.getBigDecimal(4), rs.getBigDecimal(5), rs.getBigDecimal(6),
                rs.getBigDecimal(7)));
    }

    public List<DeviationRow> topDeviations(UUID org, LocalDate from, LocalDate to, int limit) {
        String sql = """
                SELECT cm.contract_id, c.code, c.counterparty_name, cm.competence, cm.contracted_mwh, cm.consumed_mwh,
                       cm.deviation_mwh, cm.outside_band_mwh, pld.price_brl_mwh
                FROM consumption_measurements cm
                JOIN contracts c ON c.id = cm.contract_id
                LEFT JOIN pld_prices pld ON pld.submarket = cm.submarket AND pld.competence = cm.competence
                WHERE cm.org_id = :org AND cm.competence BETWEEN :from AND :to AND cm.contracted_mwh > 0
                ORDER BY ABS(cm.deviation_mwh) / cm.contracted_mwh DESC, cm.competence DESC
                LIMIT :limit
                """;
        return jdbc.query(sql, params(org, from, to).addValue("limit", limit), (rs, i) -> new DeviationRow(
                rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getObject(4, LocalDate.class),
                rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getBigDecimal(7), rs.getBigDecimal(8), rs.getBigDecimal(9)));
    }

    /** Position of one month: purchases in force vs sales (measured consumption, or contracted volume when not yet measured). */
    public List<MonthPositionRow> monthPosition(UUID org, LocalDate month) {
        String sql = """
                WITH months AS (SELECT CAST(:from AS date) AS m),
                purchased AS (
                  SELECT c.submarket, SUM(c.monthly_volume_mwh) AS vol
                  FROM months mo JOIN contracts c ON c.org_id = :org AND c.type = 'PURCHASE' AND %s
                  GROUP BY c.submarket),
                sold AS (
                  SELECT c.submarket, SUM(COALESCE(cm.consumed_mwh, c.monthly_volume_mwh)) AS vol
                  FROM months mo JOIN contracts c ON c.org_id = :org AND c.type = 'SALE' AND %s
                  LEFT JOIN consumption_measurements cm ON cm.contract_id = c.id AND cm.competence = mo.m
                  GROUP BY c.submarket)
                SELECT s.sub, COALESCE(p.vol, 0), COALESCE(so.vol, 0), pld.price_brl_mwh
                FROM (VALUES ('SE'), ('S'), ('NE'), ('N')) AS s(sub)
                LEFT JOIN purchased p ON p.submarket = s.sub
                LEFT JOIN sold so ON so.submarket = s.sub
                LEFT JOIN pld_prices pld ON pld.submarket = s.sub AND pld.competence = CAST(:from AS date)
                """.formatted(IN_FORCE, IN_FORCE);
        return jdbc.query(sql, params(org, month, month), (rs, i) -> new MonthPositionRow(Submarket.valueOf(rs.getString(1)),
                rs.getBigDecimal(2), rs.getBigDecimal(3), rs.getBigDecimal(4)));
    }

    /** Purchase contracts in force per submarket/month (for WAPP computed in Java). */
    public List<PurchaseRow> purchasesInForce(UUID org, Submarket submarket, LocalDate from, LocalDate to) {
        String sql = "WITH " + MONTHS + " " + """
                SELECT mo.m, c.monthly_volume_mwh, c.price_brl_mwh
                FROM months mo JOIN contracts c ON c.org_id = :org AND c.type = 'PURCHASE' AND c.submarket = :sub AND %s
                """.formatted(IN_FORCE);
        return jdbc.query(sql, params(org, from, to).addValue("sub", submarket.name()), (rs, i) -> new PurchaseRow(
                rs.getObject(1, LocalDate.class), rs.getBigDecimal(2), rs.getBigDecimal(3)));
    }

    public Map<LocalDate, BigDecimal> pld(Submarket submarket, LocalDate from, LocalDate to) {
        Map<LocalDate, BigDecimal> out = new java.util.TreeMap<>();
        jdbc.query("SELECT competence, price_brl_mwh FROM pld_prices WHERE submarket = :sub AND competence BETWEEN :from AND :to",
                new MapSqlParameterSource().addValue("sub", submarket.name()).addValue("from", from).addValue("to", to),
                rs -> {
                    out.put(rs.getObject(1, LocalDate.class), rs.getBigDecimal(2));
                });
        return out;
    }

    public List<PldRow> pldPrices(Submarket submarket, LocalDate from, LocalDate to) {
        return jdbc.query("""
                SELECT submarket, competence, price_brl_mwh, simulated FROM pld_prices
                WHERE (CAST(:sub AS varchar) IS NULL OR submarket = :sub) AND competence BETWEEN :from AND :to
                ORDER BY competence, submarket
                """, new MapSqlParameterSource().addValue("sub", submarket == null ? null : submarket.name())
                .addValue("from", from).addValue("to", to), (rs, i) -> new PldRow(Submarket.valueOf(rs.getString(1)),
                rs.getObject(2, LocalDate.class), rs.getBigDecimal(3), rs.getBoolean(4)));
    }

    public List<SettlementRow> settlements(UUID org, Submarket submarket, LocalDate from, LocalDate to) {
        return jdbc.query("""
                SELECT competence, submarket, purchased_mwh, sold_mwh, net_position_mwh, pld_brl_mwh, amount_brl, direction, settled_at
                FROM settlements WHERE org_id = :org AND (CAST(:sub AS varchar) IS NULL OR submarket = :sub)
                  AND competence BETWEEN :from AND :to
                ORDER BY competence, submarket
                """, params(org, from, to).addValue("sub", submarket == null ? null : submarket.name()),
                (rs, i) -> new SettlementRow(rs.getObject(1, LocalDate.class), Submarket.valueOf(rs.getString(2)),
                        rs.getBigDecimal(3), rs.getBigDecimal(4), rs.getBigDecimal(5), rs.getBigDecimal(6),
                        rs.getBigDecimal(7), rs.getString(8), rs.getTimestamp(9).toInstant()));
    }

    public List<SeriesRow> consumptionSeries(UUID org, boolean activeOnly, LocalDate from, LocalDate to) {
        String sql = """
                SELECT c.id, c.code, c.counterparty_name, c.customer_id, c.monthly_volume_mwh, c.flexibility_pct,
                       cm.competence, cm.consumed_mwh, cm.contracted_mwh
                FROM contracts c JOIN consumption_measurements cm ON cm.contract_id = c.id
                WHERE c.org_id = :org AND c.type = 'SALE' AND (:activeOnly = false OR c.status = 'ACTIVE')
                  AND cm.competence BETWEEN :from AND :to
                ORDER BY c.id, cm.competence
                """;
        return jdbc.query(sql, params(org, from, to).addValue("activeOnly", activeOnly), (rs, i) -> new SeriesRow(
                rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getObject(4, UUID.class),
                rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getObject(7, LocalDate.class), rs.getBigDecimal(8),
                rs.getBigDecimal(9)));
    }

    public record MonthRow(LocalDate month, BigDecimal purchasedMwh, BigDecimal purchaseCostBrl,
                           BigDecimal committedSoldMwh, BigDecimal consumedMwh, BigDecimal billableMwh,
                           BigDecimal revenueBrl, BigDecimal acquisitionCostBrl, BigDecimal settlementCostBrl) {
    }

    public record PositionRow(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal exposureBrl) {
    }

    public record ContractResultRow(UUID contractId, String code, String counterpartyName, Submarket submarket,
                                    String status, BigDecimal billableMwh, BigDecimal revenueBrl, BigDecimal costBrl) {
    }

    public record ExpiringRow(UUID contractId, String code, String type, String counterpartyName, Submarket submarket,
                              LocalDate endDate, BigDecimal monthlyVolumeMwh, BigDecimal priceBrlMwh, boolean renewed) {
    }

    public record DeviationSummaryRow(long measured, long aboveBand, long belowBand, BigDecimal aboveBandMwh,
                                      BigDecimal belowBandMwh, BigDecimal netDeviationMwh, BigDecimal settlementCostBrl) {
    }

    public record DeviationRow(UUID contractId, String code, String counterpartyName, LocalDate competence,
                               BigDecimal contractedMwh, BigDecimal consumedMwh, BigDecimal deviationMwh,
                               BigDecimal outsideBandMwh, BigDecimal pldBrlMwh) {
    }

    public record MonthPositionRow(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal pldBrlMwh) {
    }

    public record PurchaseRow(LocalDate month, BigDecimal volumeMwh, BigDecimal priceBrlMwh) {
    }

    public record PldRow(Submarket submarket, LocalDate competence, BigDecimal priceBrlMwh, boolean simulated) {
    }

    public record SettlementRow(LocalDate competence, Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh,
                                BigDecimal netPositionMwh, BigDecimal pldBrlMwh, BigDecimal amountBrl, String direction,
                                java.time.Instant settledAt) {
    }

    public record SeriesRow(UUID contractId, String code, String counterpartyName, UUID customerId,
                            BigDecimal monthlyVolumeMwh, BigDecimal flexibilityPct, LocalDate competence,
                            BigDecimal consumedMwh, BigDecimal contractedMwh) {
    }
}
