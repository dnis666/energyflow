package dev.energyflow.trading.adapter.messaging;

import dev.energyflow.trading.application.EventTypes;
import dev.energyflow.trading.application.OpportunityWonHandler;
import dev.energyflow.trading.application.OpportunityWonHandler.OpportunityWon;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.web.CorrelationId;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.MDC;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
public class OpportunityWonListener {

    private final OpportunityWonHandler handler;
    private final JsonMapper jsonMapper;

    public OpportunityWonListener(OpportunityWonHandler handler, JsonMapper jsonMapper) {
        this.handler = handler;
        this.jsonMapper = jsonMapper;
    }

    @KafkaListener(id = "opportunity-won", topics = EventTypes.OPPORTUNITY_WON_TOPIC,
            autoStartup = "${energyflow.kafka.consumer-enabled:true}")
    public void onMessage(ConsumerRecord<String, String> record) {
        OpportunityWon event = parse(record.value());
        Header header = record.headers().lastHeader(CorrelationId.HEADER);
        String correlation = header != null ? new String(header.value()) : text(jsonMapper.readTree(record.value()), "correlationId", false);
        MDC.put(CorrelationId.MDC_KEY, correlation != null ? correlation : UUID.randomUUID().toString());
        try {
            handler.handle(event);
        } finally {
            MDC.remove(CorrelationId.MDC_KEY);
        }
    }

    OpportunityWon parse(String value) {
        try {
            JsonNode root = jsonMapper.readTree(value);
            JsonNode p = root.path("payload");
            JsonNode customer = p.path("customer");
            int term = p.path("termMonths").asInt(0);
            if (term < 1) {
                throw new InvalidEventException("termMonths must be >= 1");
            }
            LocalDate start = LocalDate.parse(text(p, "startDate", true));
            if (start.getDayOfMonth() != 1) {
                throw new InvalidEventException("startDate must be the first day of a month");
            }
            return new OpportunityWon(uuid(root, "eventId"), uuid(root, "orgId"), uuid(p, "opportunityId"),
                    uuid(customer, "id"), text(customer, "legalName", true), text(customer, "cnpj", true),
                    text(customer, "segment", true), Submarket.valueOf(text(customer, "submarket", true)),
                    new BigDecimal(text(p, "monthlyVolumeMwh", true)), new BigDecimal(text(p, "proposedPriceBrlMwh", true)),
                    term, start, uuid(p, "ownerId"));
        } catch (InvalidEventException e) {
            throw e;
        } catch (JacksonException | IllegalArgumentException | java.time.DateTimeException e) {
            throw new InvalidEventException("Invalid commercial.opportunity.won.v1 message: " + e.getMessage(), e);
        }
    }

    private static UUID uuid(JsonNode node, String field) {
        return UUID.fromString(text(node, field, true));
    }

    private static String text(JsonNode node, String field, boolean required) {
        JsonNode v = node.get(field);
        if (v == null || v.isNull()) {
            if (required) {
                throw new InvalidEventException("Missing field " + field);
            }
            return null;
        }
        return v.asString();
    }
}
