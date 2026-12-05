package dev.energyflow.trading.it;

import static dev.energyflow.trading.support.TestJwt.ORG_A;
import static dev.energyflow.trading.support.TestJwt.ORG_B;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.energyflow.trading.seed.SeedLoader;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

class SeedAndDashboardIT extends AbstractIT {

    static final Path SEED = Path.of("src/test/resources/seed/test");
    static final List<String> TABLES = List.of("customers", "suppliers", "consumer_units", "contracts", "contract_revisions",
            "consumption_measurements", "pld_prices", "settlements");

    @Autowired
    SeedLoader loader;

    @BeforeEach
    void seed() {
        loader.load(SEED);
    }

    private Map<String, Integer> counts() {
        Map<String, Integer> m = new java.util.HashMap<>();
        TABLES.forEach(t -> m.put(t, jdbc.queryForObject("select count(*) from " + t, Integer.class)));
        return m;
    }

    @Test
    void seedIsIdempotentAndPublishesNoEvents() {
        Map<String, Integer> before = counts();
        loader.load(SEED);
        assertThat(counts()).isEqualTo(before);
        assertThat(jdbc.queryForObject("select count(*) from contracts where created_by = 'seed'", Integer.class)).isEqualTo(24);
        assertThat(jdbc.queryForObject("select count(*) from consumption_measurements where created_by = 'seed'", Integer.class))
                .isGreaterThan(200);
        assertThat(jdbc.queryForObject("""
                select count(*) from outbox_events o join contracts c on c.id = o.aggregate_id where c.created_by = 'seed'
                """, Integer.class)).isZero();
        // band computation of the loader matches the domain rule
        assertThat(jdbc.queryForObject("""
                select count(*) from consumption_measurements where created_by = 'seed'
                  and billable_mwh <> least(greatest(consumed_mwh, min_mwh), max_mwh)
                """, Integer.class)).isZero();
    }

    @Test
    void dashboardAggregatesMatchIndependentComputation() throws Exception {
        String auth = bearer("exec", ORG_A, "EXECUTIVE");
        JsonNode d = body(mvc.perform(get("/api/v1/energy/dashboard?from=2025-12&to=2026-11").header("Authorization", auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.months.length()").value(12))
                .andExpect(jsonPath("$.meta.pldSimulated").value(true)));

        BigDecimal sqlRevenue = jdbc.queryForObject("""
                select coalesce(sum(billable_mwh * price_brl_mwh), 0) from consumption_measurements
                where org_id = ? and competence = date '2026-11-01'
                """, BigDecimal.class, ORG_A);
        JsonNode nov = d.get("months").get(11);
        assertThat(nov.get("competence").asString()).isEqualTo("2026-11");
        assertThat(new BigDecimal(nov.get("revenueBrl").asString())).isEqualByComparingTo(sqlRevenue.setScale(2, java.math.RoundingMode.HALF_EVEN));

        JsonNode top = d.get("topContracts").get(0);
        JsonNode profit = body(mvc.perform(get("/api/v1/energy/contracts/" + top.get("contractId").asString()
                + "/profitability?from=2025-12&to=2026-11").header("Authorization", auth)).andExpect(status().isOk()));
        assertThat(new BigDecimal(profit.get("revenueBrl").asString()).doubleValue())
                .isCloseTo(new BigDecimal(top.get("revenueBrl").asString()).doubleValue(), within(0.10));
        assertThat(new BigDecimal(profit.get("marginBrl").asString()).doubleValue())
                .isCloseTo(new BigDecimal(top.get("marginBrl").asString()).doubleValue(), within(0.50));

        for (JsonNode c : d.get("topContracts")) {
            assertThat(jdbc.queryForObject("select org_id::text from contracts where id = ?::uuid", String.class,
                    c.get("contractId").asString())).isEqualTo(ORG_A.toString());
        }
        long expected = jdbc.queryForObject("""
                select count(*) from contracts where org_id = ? and status = 'ACTIVE'
                  and end_date between date '2026-12-04' and date '2026-12-04' + 120
                """, Long.class, ORG_A);
        assertThat(d.get("expiringContracts").size()).isEqualTo((int) expected);
        assertThat(d.get("deviations").get("measurements").asLong()).isEqualTo(jdbc.queryForObject("""
                select count(*) from consumption_measurements where org_id = ? and competence between date '2025-12-01' and date '2026-11-01'
                """, Long.class, ORG_A));
    }

    @Test
    void analyticsEndpointsAreTenantScoped() throws Exception {
        String auth = bearer("fin", ORG_B, "FINANCIAL_ANALYST");
        mvc.perform(get("/api/v1/energy/analytics/exposure?competence=2026-11").header("Authorization", auth))
                .andExpect(status().isOk()).andExpect(jsonPath("$.submarkets.length()").value(4));
        mvc.perform(get("/api/v1/energy/analytics/portfolio?from=2025-12&to=2026-11").header("Authorization", auth))
                .andExpect(status().isOk()).andExpect(jsonPath("$.result.salesRevenueBrl").exists());
        mvc.perform(get("/api/v1/energy/analytics/overconsumption-risk").header("Authorization", auth)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/energy/analytics/anomalies?from=2024-12&to=2026-11").header("Authorization", auth)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/energy/market/pld?submarket=SE&from=2026-01&to=2026-12").header("Authorization", auth))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(12)).andExpect(jsonPath("$[0].simulated").value(true));
        mvc.perform(get("/api/v1/energy/market/settlements?from=2026-01&to=2026-06").header("Authorization", auth))
                .andExpect(status().isOk());
        JsonNode measurements = body(mvc.perform(get("/api/v1/energy/measurements?from=2024-12&to=2026-11&size=200")
                .header("Authorization", auth)).andExpect(status().isOk()));
        for (JsonNode m : measurements.get("items")) {
            assertThat(jdbc.queryForObject("select org_id::text from contracts where id = ?::uuid", String.class,
                    m.get("contractId").asString())).isEqualTo(ORG_B.toString());
        }
        mvc.perform(get("/api/v1/energy/customers?size=5").header("Authorization", auth))
                .andExpect(status().isOk()).andExpect(jsonPath("$.size").value(5));
    }
}
