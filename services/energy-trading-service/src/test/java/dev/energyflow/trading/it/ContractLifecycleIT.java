package dev.energyflow.trading.it;

import static dev.energyflow.trading.support.TestJwt.ORG_A;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.energyflow.trading.application.LifecycleJobs;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.UUID;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import tools.jackson.databind.JsonNode;

class ContractLifecycleIT extends AbstractIT {

    static final String TRADER_1 = "trader-1";
    static final String TRADER_2 = "trader-2";
    static final String OWNER = "7f3e9d10-0000-4000-8000-000000000006";

    @Autowired
    LifecycleJobs jobs;

    static String opportunityWon(UUID eventId, UUID opportunityId, UUID customerId, String start) {
        return """
                {"eventId":"%s","eventType":"commercial.opportunity.won","schemaVersion":1,"occurredAt":"2026-12-04T10:00:00Z",
                 "orgId":"%s","correlationId":"corr-%s","producer":"commercial-service",
                 "payload":{"opportunityId":"%s","customer":{"id":"%s","legalName":"Metalúrgica Teste Ltda",
                 "cnpj":"12.345.678/0001-95","segment":"INDUSTRIA","submarket":"SE"},"monthlyVolumeMwh":"100.000",
                 "proposedPriceBrlMwh":"200.00","termMonths":12,"startDate":"%s","ownerId":"%s"}}
                """.formatted(eventId, ORG_A, eventId, opportunityId, customerId, start, OWNER);
    }

    String createContract(String subject, UUID customer, String start, String volume, String price, int months) throws Exception {
        String req = """
                {"type":"SALE","customerId":"%s","monthlyVolumeMwh":"%s","priceBrlMwh":"%s","flexibilityPct":"10.00",
                 "startDate":"%s","termMonths":%d}
                """.formatted(customer, volume, price, start, months);
        JsonNode c = body(mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer(subject, ORG_A, "ENERGY_TRADER"))
                .contentType(MediaType.APPLICATION_JSON).content(req)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT")));
        return c.get("id").asString();
    }

    void submit(String id, String subject) throws Exception {
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/submit").header("Authorization", bearer(subject, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PENDING_APPROVAL"));
    }

    @Test
    void opportunityWonCreatesPendingContractIdempotentlyAndApprovalPublishesActivation() throws Exception {
        UUID eventId = UUID.randomUUID();
        UUID opportunity = UUID.randomUUID();
        UUID customer = UUID.randomUUID();
        publish("commercial.opportunity.won.v1", opportunity.toString(), opportunityWon(eventId, opportunity, customer, "2026-12-01"));
        publish("commercial.opportunity.won.v1", opportunity.toString(), opportunityWon(eventId, opportunity, customer, "2026-12-01"));
        UUID secondEvent = UUID.randomUUID();
        publish("commercial.opportunity.won.v1", opportunity.toString(), opportunityWon(secondEvent, opportunity, customer, "2026-12-01"));

        await().atMost(Duration.ofSeconds(30)).until(() -> jdbc.queryForObject(
                "select count(*) from processed_events where event_id in (?, ?)", Integer.class, eventId, secondEvent) == 2);
        assertThat(jdbc.queryForObject("select count(*) from contracts where origin_opportunity_id = ?", Integer.class, opportunity))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("select legal_name from customers where id = ?", String.class, customer))
                .isEqualTo("Metalúrgica Teste Ltda");
        String contractId = jdbc.queryForObject("select id::text from contracts where origin_opportunity_id = ?", String.class, opportunity);

        mvc.perform(get("/api/v1/energy/contracts/" + contractId).header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING_APPROVAL"))
                .andExpect(jsonPath("$.type").value("SALE"))
                .andExpect(jsonPath("$.originOpportunityId").value(opportunity.toString()))
                .andExpect(jsonPath("$.createdBy").value(OWNER))
                .andExpect(jsonPath("$.monthlyVolumeMwh").value("100.000"))
                .andExpect(jsonPath("$.flexibilityPct").value("10.00"));

        mvc.perform(post("/api/v1/energy/contracts/" + contractId + "/approve")
                        .header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .header("X-Correlation-Id", "it-approve-" + contractId))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Correlation-Id", "it-approve-" + contractId))
                .andExpect(jsonPath("$.status").value("ACTIVE"));

        ConsumerRecord<String, String> record = awaitRecord("energy.contract.activated.v1", r -> contractId.equals(r.key()),
                Duration.ofSeconds(30)).orElseThrow();
        JsonNode envelope = json.readTree(record.value());
        assertThat(envelope.get("eventType").asString()).isEqualTo("energy.contract.activated");
        assertThat(envelope.get("schemaVersion").asInt()).isEqualTo(1);
        assertThat(envelope.get("producer").asString()).isEqualTo("energy-trading-service");
        assertThat(envelope.get("orgId").asString()).isEqualTo(ORG_A.toString());
        assertThat(envelope.get("correlationId").asString()).isEqualTo("it-approve-" + contractId);
        JsonNode payload = envelope.get("payload");
        assertThat(payload.get("contractId").asString()).isEqualTo(contractId);
        assertThat(payload.get("type").asString()).isEqualTo("SALE");
        assertThat(payload.get("monthlyVolumeMwh").asString()).isEqualTo("100.000");
        assertThat(payload.get("priceBrlMwh").asString()).isEqualTo("200.00");
        assertThat(payload.get("flexibilityPct").asString()).isEqualTo("10.00");
        assertThat(payload.get("opportunityId").asString()).isEqualTo(opportunity.toString());
        assertThat(payload.get("counterparty").get("document").asString()).isEqualTo("12.345.678/0001-95");
        assertThat(payload.get("endDate").asString()).isEqualTo("2027-11-30");
        assertThat(new String(record.headers().lastHeader("X-Correlation-Id").value(), StandardCharsets.UTF_8))
                .isEqualTo("it-approve-" + contractId);

        mvc.perform(get("/api/v1/energy/contracts/" + contractId + "/audit").header("Authorization", bearer(TRADER_1, ORG_A, "AUDITOR")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].action").value("CREATED_FROM_OPPORTUNITY"))
                .andExpect(jsonPath("$[1].action").value("APPROVED"))
                .andExpect(jsonPath("$[1].toStatus").value("ACTIVE"))
                .andExpect(jsonPath("$[1].actor").value(TRADER_1));
    }

    @Test
    void invalidOpportunityEventGoesToDlqWithoutSideEffects() throws Exception {
        String marker = "garbage-" + UUID.randomUUID();
        publish("commercial.opportunity.won.v1", marker, "{\"not\":\"an envelope\"}");
        assertThat(awaitRecord("commercial.opportunity.won.v1.dlq", r -> marker.equals(r.key()), Duration.ofSeconds(30))).isPresent();
    }

    @Test
    void fourEyesRuleAndExecutiveThreshold() throws Exception {
        UUID customer = insertCustomer(ORG_A, "SE");
        String small = createContract(TRADER_1, customer, "2027-02-01", "100.000", "200.00", 12);
        submit(small, TRADER_1);
        mvc.perform(post("/api/v1/energy/contracts/" + small + "/approve").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/four-eyes-violation"));
        mvc.perform(post("/api/v1/energy/contracts/" + small + "/approve").header("Authorization", bearer(TRADER_2, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("APPROVED"));

        String large = createContract(TRADER_1, customer, "2027-01-01", "5000.000", "300.00", 24);
        submit(large, TRADER_1);
        mvc.perform(post("/api/v1/energy/contracts/" + large + "/approve").header("Authorization", bearer(TRADER_2, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/approval-required"));
        mvc.perform(post("/api/v1/energy/contracts/" + large + "/approve").header("Authorization", bearer("auditor-1", ORG_A, "AUDITOR")))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/energy/contracts/" + large + "/approve").header("Authorization", bearer("exec-1", ORG_A, "EXECUTIVE")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("APPROVED"))
                .andExpect(jsonPath("$.totalValueBrl").value("36000000.00"));

        // Scheduled activation once the start date is reached (simulated by moving the start into the past).
        jdbc.update("update contracts set start_date = date '2026-12-01', end_date = date '2027-11-30' where id = ?::uuid", small);
        LifecycleJobs.JobResult result = jobs.runLifecycle();
        assertThat(result.activated()).isGreaterThanOrEqualTo(1);
        assertThat(jdbc.queryForObject("select status from contracts where id = ?::uuid", String.class, small)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id = ?::uuid and event_type = 'energy.contract.activated'",
                Integer.class, small)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select status from contracts where id = ?::uuid", String.class, large)).isEqualTo("APPROVED");
    }

    @Test
    void negotiationRevisionsRenewalAndAmendmentThreshold() throws Exception {
        UUID customer = insertCustomer(ORG_A, "S");
        String id = createContract(TRADER_1, customer, "2027-03-01", "200.000", "180.00", 12);
        submit(id, TRADER_1);
        mvc.perform(put("/api/v1/energy/contracts/" + id + "/terms").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"monthlyVolumeMwh\":\"220.000\",\"priceBrlMwh\":\"175.50\",\"flexibilityPct\":\"15.00\",\"termMonths\":24,\"reason\":\"contraproposta\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.currentRevision").value(2))
                .andExpect(jsonPath("$.endDate").value("2029-02-28"));
        mvc.perform(put("/api/v1/energy/contracts/" + id + "/terms").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"monthlyVolumeMwh\":\"220.000\",\"priceBrlMwh\":\"175.50\",\"flexibilityPct\":\"45.00\"}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(get("/api/v1/energy/contracts/" + id + "/revisions").header("Authorization", bearer(TRADER_1, ORG_A, "SALES_MANAGER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].kind").value("ORIGINAL"))
                .andExpect(jsonPath("$[1].kind").value("PROPOSAL"))
                .andExpect(jsonPath("$[1].priceBrlMwh").value("175.50"));

        String active = createContract(TRADER_1, customer, "2026-01-01", "100.000", "200.00", 12);
        submit(active, TRADER_1);
        mvc.perform(post("/api/v1/energy/contracts/" + active + "/approve").header("Authorization", bearer(TRADER_2, ORG_A, "ENERGY_TRADER")))
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        mvc.perform(put("/api/v1/energy/contracts/" + active + "/terms").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"monthlyVolumeMwh\":\"9000.000\",\"priceBrlMwh\":\"200.00\",\"flexibilityPct\":\"10.00\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/v1/energy/contracts/" + active + "/terms").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"monthlyVolumeMwh\":\"110.000\",\"priceBrlMwh\":\"205.00\",\"flexibilityPct\":\"10.00\",\"reason\":\"aditivo\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.currentRevision").value(2));
        mvc.perform(post("/api/v1/energy/contracts/" + active + "/renew").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"termMonths\":24}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.renewalOfId").value(active))
                .andExpect(jsonPath("$.startDate").value("2027-01-01"))
                .andExpect(jsonPath("$.priceBrlMwh").value("205.00"));
        mvc.perform(post("/api/v1/energy/contracts/" + active + "/renew").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/v1/energy/contracts/" + active + "/price-adjustment").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.due").value(false))
                .andExpect(jsonPath("$.simulatedIndex").value(true));
    }

    @Test
    void annualIpcaAdjustmentOnAnniversary() throws Exception {
        UUID customer = insertCustomer(ORG_A, "NE");
        String id = createContract(TRADER_1, customer, "2025-12-01", "100.000", "200.00", 36);
        submit(id, TRADER_1);
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/approve").header("Authorization", bearer(TRADER_2, ORG_A, "ENERGY_TRADER")))
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        JsonNode preview = body(mvc.perform(get("/api/v1/energy/contracts/" + id + "/price-adjustment")
                .header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))).andExpect(status().isOk()));
        assertThat(preview.get("due").asBoolean()).isTrue();
        assertThat(preview.get("windowStart").asString()).isEqualTo("2025-12");
        assertThat(preview.get("windowEnd").asString()).isEqualTo("2026-11");
        String expected = preview.get("adjustedPriceBrlMwh").asString();
        assertThat(new java.math.BigDecimal(expected)).isGreaterThan(new java.math.BigDecimal("200.00"));
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/price-adjustment").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.priceBrlMwh").value(expected))
                .andExpect(jsonPath("$.lastAdjustedYear").value(2026));
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/price-adjustment").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isUnprocessableContent());
    }

    @Test
    void measurementPublishesConsumptionMeasuredAndRejectsDuplicates() throws Exception {
        UUID customer = insertCustomer(ORG_A, "SE");
        String id = createContract(TRADER_1, customer, "2026-06-01", "1000.000", "210.00", 12);
        submit(id, TRADER_1);
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/approve").header("Authorization", bearer(TRADER_2, ORG_A, "ENERGY_TRADER")))
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        String auth = bearer(TRADER_1, ORG_A, "ENERGY_TRADER");
        String measurement = body(mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-10\",\"consumedMwh\":\"1250.000\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.billableMwh").value("1100.000"))
                .andExpect(jsonPath("$.deviationMwh").value("250.000"))
                .andExpect(jsonPath("$.outsideBandMwh").value("150.000"))
                .andExpect(jsonPath("$.minMwh").value("900.000"))
                .andExpect(jsonPath("$.priceBrlMwh").value("210.00"))).get("id").asString();

        ConsumerRecord<String, String> record = awaitRecord("energy.consumption.measured.v1",
                r -> r.value().contains(measurement), Duration.ofSeconds(30)).orElseThrow();
        JsonNode payload = json.readTree(record.value()).get("payload");
        assertThat(payload.get("contractId").asString()).isEqualTo(id);
        assertThat(payload.get("customerId").asString()).isEqualTo(customer.toString());
        assertThat(payload.get("competence").asString()).isEqualTo("2026-10");
        assertThat(payload.get("consumedMwh").asString()).isEqualTo("1250.000");
        assertThat(payload.get("contractedMwh").asString()).isEqualTo("1000.000");
        assertThat(payload.get("billableMwh").asString()).isEqualTo("1100.000");
        assertThat(payload.get("deviationMwh").asString()).isEqualTo("250.000");
        assertThat(payload.get("priceBrlMwh").asString()).isEqualTo("210.00");

        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-10\",\"consumedMwh\":\"1250.000\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(measurement));
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-10\",\"consumedMwh\":\"999.000\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/duplicate-measurement"));
        assertThat(jdbc.queryForObject("select count(*) from outbox_events where event_type = 'energy.consumption.measured' and aggregate_id = ?::uuid",
                Integer.class, id)).isEqualTo(1);
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-12\",\"consumedMwh\":\"1000.000\"}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-05\",\"consumedMwh\":\"1000.000\"}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-09\",\"consumedMwh\":\"700.000\"}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.billableMwh").value("900.000"));
        mvc.perform(get("/api/v1/energy/contracts/" + id + "/consumption").header("Authorization", auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].competence").value("2026-09"))
                .andExpect(jsonPath("$[1].outsideBandMwh").value("150.000"));
        mvc.perform(get("/api/v1/energy/contracts/" + id + "/profitability?from=2026-09&to=2026-10").header("Authorization", auth))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revenueBrl").value("420000.00"))
                .andExpect(jsonPath("$.months.length()").value(2));

        mvc.perform(post("/api/v1/energy/contracts/" + id + "/terminate").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"Rescisão por inadimplência\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("TERMINATED"));
        JsonNode terminated = json.readTree(awaitRecord("energy.contract.terminated.v1", r -> id.equals(r.key()), Duration.ofSeconds(30))
                .orElseThrow().value());
        assertThat(terminated.get("payload").get("reason").asString()).isEqualTo("Rescisão por inadimplência");
    }

    @Test
    void purchaseContractsCannotReceiveMeasurements() throws Exception {
        UUID supplier = UUID.randomUUID();
        jdbc.update("insert into suppliers (id, org_id, name, cnpj, energy_source, submarket) values (?, ?, 'Usina Teste', '11.111.111/0001-11', 'EOLICA', 'NE')",
                supplier, ORG_A);
        String body = """
                {"type":"PURCHASE","supplierId":"%s","monthlyVolumeMwh":"500.000","priceBrlMwh":"150.00","startDate":"2026-01-01","termMonths":36}
                """.formatted(supplier);
        JsonNode c = body(mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.energySource").value("EOLICA")).andExpect(jsonPath("$.submarket").value("NE"))
                .andExpect(jsonPath("$.flexibilityPct").value("10.00")));
        String id = c.get("id").asString();
        assertThat(c.get("code").asString()).startsWith("CC-2026-");
        mvc.perform(post("/api/v1/energy/contracts/" + id + "/measurements").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-10\",\"consumedMwh\":\"1.000\"}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer(TRADER_1, ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("2026-01-01", "2026-01-15")))
                .andExpect(status().isUnprocessableContent());
    }
}
