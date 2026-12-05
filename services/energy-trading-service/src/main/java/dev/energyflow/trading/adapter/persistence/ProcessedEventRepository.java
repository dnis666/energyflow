package dev.energyflow.trading.adapter.persistence;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Consumer idempotency ledger; insert happens in the same transaction as the side effect. */
@Repository
public class ProcessedEventRepository {

    private final JdbcTemplate jdbc;

    public ProcessedEventRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** @return true when the event was not processed before (row inserted), false for a duplicate. */
    public boolean markProcessed(UUID eventId, String topic) {
        return jdbc.update("insert into processed_events (event_id, topic) values (?, ?) on conflict (event_id) do nothing",
                eventId, topic) == 1;
    }
}
