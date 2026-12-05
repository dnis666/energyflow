package dev.energyflow.trading.seed;

import dev.energyflow.trading.domain.calc.FlexibilityBand;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Loads the synthetic dataset produced by {@code scripts/seed/generate.mjs} (only the files this context owns) with
 * JDBC batches. Idempotent (ON CONFLICT DO NOTHING / UPSERT). Seed statuses are authoritative as of 2026-12-04, so no
 * events are written to the outbox for historical contracts or measurements.
 */
@Component
public class SeedLoader {

    public static final String SEED_ACTOR = "seed";
    private static final Logger log = LoggerFactory.getLogger(SeedLoader.class);
    private static final int BATCH = 1000;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final JsonMapper json;

    public SeedLoader(JdbcTemplate jdbc, TransactionTemplate tx, JsonMapper json) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.json = json;
    }

    public Map<String, Integer> load(Path dir) {
        if (!Files.isDirectory(dir)) {
            throw new IllegalStateException("Seed directory not found: " + dir.toAbsolutePath()
                    + " (run: node scripts/seed/generate.mjs <profile>)");
        }
        long start = System.nanoTime();
        Map<String, Integer> counts = new LinkedHashMap<>();
        tx.executeWithoutResult(status -> {
            counts.put("pldPrices", pld(read(dir, "pldPrices")));
            List<Map<String, Object>> customers = read(dir, "customers");
            List<Map<String, Object>> suppliers = read(dir, "suppliers");
            counts.put("customers", customers(customers));
            counts.put("suppliers", suppliers(suppliers));
            counts.put("consumerUnits", units(read(dir, "consumerUnits")));
            Map<String, String> documents = new HashMap<>();
            customers.forEach(c -> documents.put(str(c, "id"), str(c, "cnpj")));
            suppliers.forEach(s -> documents.put(str(s, "id"), str(s, "cnpj")));
            List<Map<String, Object>> contracts = read(dir, "contracts");
            counts.put("contracts", contracts(contracts, documents));
            Map<String, Map<String, Object>> byId = new HashMap<>();
            contracts.forEach(c -> byId.put(str(c, "id"), c));
            counts.put("consumption", consumption(read(dir, "consumption"), byId));
            counts.put("settlements", settlements(read(dir, "settlements")));
        });
        log.info("Seed loaded from {} in {} ms: {}", dir, (System.nanoTime() - start) / 1_000_000, counts);
        return counts;
    }

    private List<Map<String, Object>> read(Path dir, String name) {
        try {
            return json.readValue(Files.readString(dir.resolve(name + ".json")), new TypeReference<>() {
            });
        } catch (IOException e) {
            throw new IllegalStateException("Cannot read seed file " + name, e);
        }
    }

    private int pld(List<Map<String, Object>> rows) {
        return batch("""
                INSERT INTO pld_prices (submarket, competence, price_brl_mwh, simulated) VALUES (?, ?, ?, ?)
                ON CONFLICT (submarket, competence) DO UPDATE SET price_brl_mwh = EXCLUDED.price_brl_mwh
                """, rows, (ps, r) -> {
            ps.setString(1, str(r, "submarket"));
            ps.setObject(2, competence(str(r, "competence")));
            ps.setBigDecimal(3, dec(r, "priceBrlMwh"));
            ps.setBoolean(4, true);
        });
    }

    private int customers(List<Map<String, Object>> rows) {
        return batch("""
                INSERT INTO customers (id, org_id, legal_name, trade_name, cnpj, segment, submarket, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET legal_name = EXCLUDED.legal_name, trade_name = EXCLUDED.trade_name,
                  segment = EXCLUDED.segment, submarket = EXCLUDED.submarket, status = EXCLUDED.status
                """, rows, (ps, r) -> {
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setString(3, str(r, "legalName"));
            ps.setString(4, str(r, "tradeName"));
            ps.setString(5, str(r, "cnpj"));
            ps.setString(6, str(r, "segment"));
            ps.setString(7, str(r, "submarket"));
            ps.setString(8, str(r, "status"));
            ps.setTimestamp(9, ts(str(r, "createdAt")));
            ps.setTimestamp(10, ts(str(r, "createdAt")));
        });
    }

    private int suppliers(List<Map<String, Object>> rows) {
        return batch("""
                INSERT INTO suppliers (id, org_id, name, cnpj, energy_source, submarket) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """, rows, (ps, r) -> {
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setString(3, str(r, "name"));
            ps.setString(4, str(r, "cnpj"));
            ps.setString(5, str(r, "energySource"));
            ps.setString(6, str(r, "submarket"));
        });
    }

    private int units(List<Map<String, Object>> rows) {
        return batch("""
                INSERT INTO consumer_units (id, org_id, customer_id, code, distributor, submarket, voltage_class, contracted_demand_kw)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
                """, rows, (ps, r) -> {
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setObject(3, uuid(r, "customerId"));
            ps.setString(4, str(r, "code"));
            ps.setString(5, str(r, "distributor"));
            ps.setString(6, str(r, "submarket"));
            ps.setString(7, str(r, "voltageClass"));
            ps.setInt(8, ((Number) r.get("contractedDemandKw")).intValue());
        });
    }

    private int contracts(List<Map<String, Object>> rows, Map<String, String> documents) {
        int n = batch("""
                INSERT INTO contracts (id, org_id, code, type, customer_id, supplier_id, counterparty_name, counterparty_document,
                  submarket, energy_source, start_date, end_date, term_months, monthly_volume_mwh, price_brl_mwh,
                  flexibility_pct, price_index, adjustment_month, billing_day, payment_term_days, status, renewal_of_id,
                  created_by, submitted_by, approved_by, approved_at, activated_at, terminated_at, termination_reason)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """, rows, (ps, r) -> {
            String status = str(r, "status");
            boolean delivered = List.of("ACTIVE", "EXPIRED", "TERMINATED").contains(status);
            String counterpartyId = r.get("customerId") != null ? str(r, "customerId") : str(r, "supplierId");
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setString(3, str(r, "code"));
            ps.setString(4, str(r, "type"));
            ps.setObject(5, uuid(r, "customerId"));
            ps.setObject(6, uuid(r, "supplierId"));
            ps.setString(7, str(r, "counterpartyName"));
            ps.setString(8, documents.get(counterpartyId));
            ps.setString(9, str(r, "submarket"));
            ps.setString(10, str(r, "energySource"));
            ps.setObject(11, LocalDate.parse(str(r, "startDate")));
            ps.setObject(12, LocalDate.parse(str(r, "endDate")));
            ps.setInt(13, ((Number) r.get("termMonths")).intValue());
            ps.setBigDecimal(14, dec(r, "monthlyVolumeMwh"));
            ps.setBigDecimal(15, dec(r, "priceBrlMwh"));
            ps.setBigDecimal(16, dec(r, "flexibilityPct"));
            ps.setString(17, str(r, "priceIndex"));
            ps.setInt(18, ((Number) r.get("adjustmentMonth")).intValue());
            ps.setInt(19, ((Number) r.get("billingDay")).intValue());
            ps.setInt(20, ((Number) r.get("paymentTermDays")).intValue());
            ps.setString(21, status);
            ps.setObject(22, uuid(r, "renewalOfId"));
            ps.setString(23, SEED_ACTOR);
            ps.setString(24, "PENDING_APPROVAL".equals(status) ? SEED_ACTOR : null);
            ps.setString(25, r.get("approvedAt") != null ? SEED_ACTOR : null);
            ps.setTimestamp(26, ts(str(r, "approvedAt")));
            ps.setTimestamp(27, delivered ? Timestamp.valueOf(LocalDate.parse(str(r, "startDate")).atStartOfDay()) : null);
            ps.setTimestamp(28, ts(str(r, "terminatedAt")));
            ps.setString(29, "TERMINATED".equals(status) ? "Customer churn (seed)" : null);
        });
        batch("""
                INSERT INTO contract_revisions (id, org_id, contract_id, revision_no, kind, monthly_volume_mwh, price_brl_mwh,
                  flexibility_pct, start_date, end_date, term_months, effective_from, reason, created_by)
                VALUES (?, ?, ?, 1, 'ORIGINAL', ?, ?, ?, ?, ?, ?, ?, 'Imported from seed', ?)
                ON CONFLICT (contract_id, revision_no) DO NOTHING
                """, rows, (ps, r) -> {
            ps.setObject(1, UUID.nameUUIDFromBytes(("rev1:" + str(r, "id")).getBytes()));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setObject(3, uuid(r, "id"));
            ps.setBigDecimal(4, dec(r, "monthlyVolumeMwh"));
            ps.setBigDecimal(5, dec(r, "priceBrlMwh"));
            ps.setBigDecimal(6, dec(r, "flexibilityPct"));
            ps.setObject(7, LocalDate.parse(str(r, "startDate")));
            ps.setObject(8, LocalDate.parse(str(r, "endDate")));
            ps.setInt(9, ((Number) r.get("termMonths")).intValue());
            ps.setObject(10, LocalDate.parse(str(r, "startDate")));
            ps.setString(11, SEED_ACTOR);
        });
        return n;
    }

    private int consumption(List<Map<String, Object>> rows, Map<String, Map<String, Object>> contracts) {
        return batch("""
                INSERT INTO consumption_measurements (id, org_id, contract_id, customer_id, consumer_unit_id, competence,
                  consumed_mwh, contracted_mwh, min_mwh, max_mwh, billable_mwh, deviation_mwh, outside_band_mwh,
                  price_brl_mwh, submarket, source, synthetic_anomaly, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (contract_id, competence) DO NOTHING
                """, rows, (ps, r) -> {
            Map<String, Object> c = contracts.get(str(r, "contractId"));
            FlexibilityBand.Result b = new FlexibilityBand(dec(c, "monthlyVolumeMwh"), dec(c, "flexibilityPct"))
                    .apply(dec(r, "consumedMwh"));
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setObject(3, uuid(r, "contractId"));
            ps.setObject(4, uuid(r, "customerId"));
            ps.setObject(5, uuid(r, "consumerUnitId"));
            ps.setObject(6, competence(str(r, "competence")));
            ps.setBigDecimal(7, b.consumedMwh());
            ps.setBigDecimal(8, b.contractedMwh());
            ps.setBigDecimal(9, b.minMwh());
            ps.setBigDecimal(10, b.maxMwh());
            ps.setBigDecimal(11, b.billableMwh());
            ps.setBigDecimal(12, b.deviationMwh());
            ps.setBigDecimal(13, b.outsideBandMwh());
            ps.setBigDecimal(14, dec(c, "priceBrlMwh"));
            ps.setString(15, str(c, "submarket"));
            ps.setString(16, str(r, "source"));
            ps.setBoolean(17, Boolean.TRUE.equals(r.get("syntheticAnomaly")));
            ps.setString(18, SEED_ACTOR);
        });
    }

    private int settlements(List<Map<String, Object>> rows) {
        return batch("""
                INSERT INTO settlements (id, org_id, competence, submarket, purchased_mwh, sold_mwh, net_position_mwh,
                  pld_brl_mwh, amount_brl, direction, settled_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, competence, submarket) DO NOTHING
                """, rows, (ps, r) -> {
            ps.setObject(1, uuid(r, "id"));
            ps.setObject(2, uuid(r, "orgId"));
            ps.setObject(3, competence(str(r, "competence")));
            ps.setString(4, str(r, "submarket"));
            ps.setBigDecimal(5, dec(r, "purchasedMwh"));
            ps.setBigDecimal(6, dec(r, "soldMwh"));
            ps.setBigDecimal(7, dec(r, "netPositionMwh"));
            ps.setBigDecimal(8, dec(r, "pldBrlMwh"));
            ps.setBigDecimal(9, dec(r, "amount"));
            ps.setString(10, str(r, "direction"));
            ps.setTimestamp(11, ts(str(r, "settledAt")));
        });
    }

    private interface Binder {
        void bind(PreparedStatement ps, Map<String, Object> row) throws SQLException;
    }

    /** @return number of rows actually inserted/updated. */
    private int batch(String sql, List<Map<String, Object>> rows, Binder binder) {
        int affected = 0;
        for (int[] chunk : jdbc.batchUpdate(sql, rows, BATCH, binder::bind)) {
            for (int c : chunk) {
                affected += c == java.sql.Statement.SUCCESS_NO_INFO ? 1 : c;
            }
        }
        return affected;
    }

    private static String str(Map<String, Object> r, String k) {
        Object v = r.get(k);
        return v == null ? null : v.toString();
    }

    private static UUID uuid(Map<String, Object> r, String k) {
        String v = str(r, k);
        return v == null ? null : UUID.fromString(v);
    }

    private static BigDecimal dec(Map<String, Object> r, String k) {
        return new BigDecimal(str(r, k));
    }

    private static LocalDate competence(String yyyyMm) {
        return LocalDate.parse(yyyyMm + "-01");
    }

    private static Timestamp ts(String iso) {
        return iso == null ? null : Timestamp.from(Instant.parse(iso));
    }
}
