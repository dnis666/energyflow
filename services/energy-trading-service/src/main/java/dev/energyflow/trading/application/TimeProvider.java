package dev.energyflow.trading.application;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;

/**
 * Business date ({@link #today()}, {@link #currentMonth()}) and timestamps ({@link #now()}) are deliberately separate:
 * a pinned reference date never freezes timestamps.
 */
public class TimeProvider {

    private final Clock clock;
    private final ZoneId zone;
    private final LocalDate referenceDate;

    /**
     * @param clock         source of instants (the real clock in production)
     * @param zone          business time zone used to derive today's date when no reference date is pinned
     * @param referenceDate fixed business date, or null to follow the clock
     */
    public TimeProvider(Clock clock, ZoneId zone, LocalDate referenceDate) {
        this.clock = clock;
        this.zone = zone;
        this.referenceDate = referenceDate;
    }

    public LocalDate today() {
        return referenceDate != null ? referenceDate : LocalDate.now(clock.withZone(zone));
    }

    public YearMonth currentMonth() {
        return YearMonth.from(today());
    }

    public Instant now() {
        return clock.instant();
    }

    public boolean referenceDatePinned() {
        return referenceDate != null;
    }
}
