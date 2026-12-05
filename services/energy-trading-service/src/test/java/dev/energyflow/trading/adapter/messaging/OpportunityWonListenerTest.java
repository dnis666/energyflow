package dev.energyflow.trading.adapter.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.domain.model.Submarket;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class OpportunityWonListenerTest {

    private final OpportunityWonListener listener = new OpportunityWonListener(null, JsonMapper.builder().build());

    static String event(String startDate, String volume) {
        return """
                {"eventId":"9a1f7a52-3d2e-4f7b-9c0e-1f2a3b4c5d6e","eventType":"commercial.opportunity.won","schemaVersion":1,
                 "occurredAt":"2026-12-04T13:21:07Z","orgId":"0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001","correlationId":"c1",
                 "producer":"commercial-service","payload":{"opportunityId":"5b3a0c8e-7d1f-4c2a-9e6b-2a1d3c4b5e6f",
                 "customer":{"id":"1d2c3b4a-5e6f-4a7b-8c9d-0e1f2a3b4c5d","legalName":"Metalúrgica X","cnpj":"12.345.678/0001-95",
                 "segment":"INDUSTRIA","submarket":"SE"},"monthlyVolumeMwh":"%s","proposedPriceBrlMwh":"212.40",
                 "termMonths":24,"startDate":"%s","ownerId":"7f3e9d10-0000-4000-8000-000000000006","futureField":1}}
                """.formatted(volume, startDate);
    }

    @Test
    void parsesEnvelopeIgnoringUnknownFields() {
        var e = listener.parse(event("2027-01-01", "850.000"));
        assertThat(e.submarket()).isEqualTo(Submarket.SE);
        assertThat(e.monthlyVolumeMwh()).isEqualByComparingTo("850.000");
        assertThat(e.startDate()).isEqualTo(LocalDate.of(2027, 1, 1));
        assertThat(e.termMonths()).isEqualTo(24);
    }

    @Test
    void invalidMessagesAreNotRetryable() {
        assertThatThrownBy(() -> listener.parse("not json")).isInstanceOf(InvalidEventException.class);
        assertThatThrownBy(() -> listener.parse(event("2027-01-15", "1.000"))).isInstanceOf(InvalidEventException.class);
        assertThatThrownBy(() -> listener.parse(event("2027-01-01", "abc"))).isInstanceOf(InvalidEventException.class);
        assertThatThrownBy(() -> listener.parse("{\"eventId\":\"x\",\"payload\":{}}")).isInstanceOf(InvalidEventException.class);
    }
}
