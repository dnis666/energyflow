package dev.energyflow.trading.it;

import static dev.energyflow.trading.support.TestJwt.ORG_A;
import static dev.energyflow.trading.support.TestJwt.ORG_B;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.energyflow.trading.support.TestJwt;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

class SecurityAndTenancyIT extends AbstractIT {

    private UUID customerA;
    private String contractA;

    @BeforeEach
    void contractInOrgA() throws Exception {
        customerA = insertCustomer(ORG_A, "SE");
        contractA = body(mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"type\":\"SALE\",\"customerId\":\"" + customerA + "\",\"monthlyVolumeMwh\":\"10.000\",\"priceBrlMwh\":\"100.00\",\"startDate\":\"2026-01-01\",\"termMonths\":12}"))
                .andExpect(status().isCreated())).get("id").asString();
        mvc.perform(post("/api/v1/energy/contracts/" + contractA + "/submit").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isOk());
    }

    @Test
    void foreignTenantGets404EverywhereAndNeverSeesData() throws Exception {
        String b = bearer("admin-b", ORG_B, "ADMIN");
        mvc.perform(get("/api/v1/energy/contracts/" + contractA).header("Authorization", b)).andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mvc.perform(post("/api/v1/energy/contracts/" + contractA + "/approve").header("Authorization", b)).andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/energy/contracts/" + contractA + "/terminate").header("Authorization", b)
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"x\"}")).andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/energy/contracts/" + contractA + "/measurements").header("Authorization", b)
                .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-10\",\"consumedMwh\":\"1.000\"}"))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/energy/contracts/" + contractA + "/audit").header("Authorization", b)).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/energy/customers/" + customerA).header("Authorization", b)).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/energy/contracts?size=200").header("Authorization", b)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].id", Matchers.not(Matchers.hasItem(contractA))));
        mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer("t-b", ORG_B, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"SALE\",\"customerId\":\"" + customerA + "\",\"monthlyVolumeMwh\":\"10.000\",\"priceBrlMwh\":\"100.00\",\"startDate\":\"2026-01-01\",\"termMonths\":12}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(get("/api/v1/energy/contracts/" + contractA).header("Authorization", bearer("admin-a", ORG_A, "ADMIN")))
                .andExpect(status().isOk());
    }

    @Test
    void roleMatrix() throws Exception {
        mvc.perform(get("/api/v1/energy/contracts")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        for (String reader : new String[] {"AUDITOR", "FINANCIAL_ANALYST", "SALES_MANAGER", "EXECUTIVE"}) {
            mvc.perform(get("/api/v1/energy/contracts/" + contractA).header("Authorization", bearer("r", ORG_A, reader)))
                    .andExpect(status().isOk());
            mvc.perform(post("/api/v1/energy/contracts/" + contractA + "/terminate").header("Authorization", bearer("r", ORG_A, reader))
                    .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"x\"}")).andExpect(status().isForbidden());
        }
        for (String outsider : new String[] {"SALES_REPRESENTATIVE", "CUSTOMER_SUCCESS"}) {
            mvc.perform(get("/api/v1/energy/contracts").header("Authorization", bearer("o", ORG_A, outsider)))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/forbidden"));
        }
        jdbc.update("insert into pld_prices (submarket, competence, price_brl_mwh) values ('SE', date '2026-11-01', 256.00) on conflict do nothing");
        mvc.perform(post("/api/v1/energy/market/scenarios").header("Authorization", bearer("f", ORG_A, "FINANCIAL_ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"competence\":\"2026-11\",\"pldShockPct\":\"10.00\",\"volumeShockPct\":\"0.00\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/energy/suppliers").header("Authorization", bearer("e", ORG_A, "EXECUTIVE"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"X\",\"cnpj\":\"11.111.111/0001-11\",\"energySource\":\"SOLAR\",\"submarket\":\"SE\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/energy/suppliers").header("Authorization", bearer("t", ORG_A, "ENERGY_TRADER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"X\",\"cnpj\":\"11.111.111/0001-11\",\"energySource\":\"SOLAR\",\"submarket\":\"SE\"}"))
                .andExpect(status().isCreated());
        mvc.perform(get("/api/v1/energy/contracts").header("Authorization",
                        "Bearer " + TestJwt.build("x", ORG_A.toString(), "another-api", TestJwt.ISSUER, "ADMIN")))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/energy/contracts").header("Authorization",
                        "Bearer " + TestJwt.build("x", null, TestJwt.AUDIENCE, TestJwt.ISSUER, "ADMIN")))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void validationErrorsAreProblemDetailsWithCorrelationId() throws Exception {
        mvc.perform(post("/api/v1/energy/contracts").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER"))
                        .header("X-Correlation-Id", "corr-validation-1")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"SALE\",\"priceBrlMwh\":\"-1\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("X-Correlation-Id", "corr-validation-1"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("https://energyflow.example/problems/validation-error"))
                .andExpect(jsonPath("$.instance").value("/api/v1/energy/contracts"))
                .andExpect(jsonPath("$.errors[*].field", Matchers.hasItems("monthlyVolumeMwh", "priceBrlMwh", "startDate", "termMonths")));
        mvc.perform(get("/api/v1/energy/contracts?sort=secret,desc").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isBadRequest()).andExpect(header().exists("X-Correlation-Id"));
        mvc.perform(get("/api/v1/energy/dashboard?from=2026-13").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/energy/contracts/not-a-uuid").header("Authorization", bearer("t1", ORG_A, "ENERGY_TRADER")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void publicOperationalEndpoints() throws Exception {
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
        mvc.perform(get("/actuator/health/readiness")).andExpect(status().isOk());
        mvc.perform(get("/api/v1/energy/openapi.json")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/v1/energy/dashboard']").exists())
                .andExpect(jsonPath("$.components.securitySchemes.bearer").exists());
    }
}
