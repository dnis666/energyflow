package dev.energyflow.trading.it;

import static dev.energyflow.trading.support.TestJwt.ORG_A;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

/**
 * A pinned REFERENCE_DATE far from the real date drives business decisions (activation, closed months, dashboard
 * window) while every timestamp keeps following the real clock and stays strictly ordered.
 */
@TestPropertySource(properties = {
        "energyflow.rules.reference-date=2030-06-15",
        "energyflow.kafka.consumer-enabled=false"
})
class ReferenceDateClockIT extends AbstractIT {

    @Test
    void timestampsFollowRealClockWhileBusinessDateFollowsReferenceDate() throws Exception {
        Instant before = Instant.now();
        UUID customer = insertCustomer(ORG_A, "SE");
        String req = """
                {"type":"SALE","customerId":"%s","monthlyVolumeMwh":"100.000","priceBrlMwh":"200.00","flexibilityPct":"10.00",
                 "startDate":"2030-06-01","termMonths":12}
                """.formatted(customer);
        JsonNode created = body(mvc.perform(post("/api/v1/energy/contracts")
                        .header("Authorization", bearer("clock-trader-1", ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON).content(req))
                .andExpect(status().isCreated()));
        String id = created.get("id").asString();

        mvc.perform(post("/api/v1/energy/contracts/" + id + "/submit")
                        .header("Authorization", bearer("clock-trader-1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk());
        // Business date 2030-06-15 is on/after the 2030-06-01 start, so approval activates immediately.
        JsonNode approved = body(mvc.perform(post("/api/v1/energy/contracts/" + id + "/approve")
                        .header("Authorization", bearer("clock-trader-2", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE")));
        Instant after = Instant.now();

        Instant createdAt = Instant.parse(created.get("createdAt").asString());
        Instant approvedAt = Instant.parse(approved.get("approvedAt").asString());
        assertThat(createdAt).isBetween(before.minusSeconds(1), after.plusSeconds(1));
        assertThat(approvedAt).isAfter(createdAt).isBetween(before.minusSeconds(1), after.plusSeconds(1));

        JsonNode audit = body(mvc.perform(get("/api/v1/energy/contracts/" + id + "/audit")
                .header("Authorization", bearer("clock-trader-1", ORG_A, "ENERGY_TRADER"))).andExpect(status().isOk()));
        List<Instant> occurred = new ArrayList<>();
        audit.forEach(a -> occurred.add(Instant.parse(a.get("occurredAt").asString())));
        assertThat(audit.get(0).get("action").asString()).isEqualTo("CREATED");
        assertThat(audit.get(2).get("action").asString()).isEqualTo("APPROVED");
        assertThat(occurred).hasSize(3);
        assertThat(occurred.get(1)).isAfter(occurred.get(0));
        assertThat(occurred.get(2)).isAfter(occurred.get(1));

        Instant outboxCreated = jdbc.queryForObject(
                "select created_at from outbox_events where aggregate_id = ?::uuid", java.sql.Timestamp.class, id).toInstant();
        assertThat(outboxCreated).isBetween(before.minusSeconds(1), after.plusSeconds(1));
        assertThat(jdbc.queryForObject("select seq from outbox_events where aggregate_id = ?::uuid", Long.class, id)).isPositive();

        // The reference month (2030-06) is still open, so it cannot be measured yet.
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements")
                        .header("Authorization", bearer("clock-trader-1", ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2030-06\",\"consumedMwh\":\"100.000\"}"))
                .andExpect(status().isUnprocessableContent());

        mvc.perform(get("/api/v1/energy/dashboard").header("Authorization", bearer("clock-trader-1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.referenceDate").value("2030-06-15"))
                .andExpect(jsonPath("$.to").value("2030-05"));
    }
}
