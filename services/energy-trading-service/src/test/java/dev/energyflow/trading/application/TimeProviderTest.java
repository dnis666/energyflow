package dev.energyflow.trading.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class TimeProviderTest {

    static final ZoneId SAO_PAULO = ZoneId.of("America/Sao_Paulo");

    /** A clock that advances one millisecond per read, like a real clock between two requests. */
    static final class TickingClock extends Clock {
        private Instant current;

        TickingClock(Instant start) {
            this.current = start;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(current, zone);
        }

        @Override
        public Instant instant() {
            Instant now = current;
            current = current.plus(Duration.ofMillis(1));
            return now;
        }
    }

    @Test
    void pinnedReferenceDateDrivesBusinessDateButNotTimestamps() {
        TickingClock clock = new TickingClock(Instant.parse("2027-03-10T18:00:00Z"));
        TimeProvider time = new TimeProvider(clock, SAO_PAULO, LocalDate.of(2026, 12, 4));

        Instant first = time.now();
        Instant second = time.now();

        assertThat(second).isAfter(first);
        assertThat(first).isEqualTo(Instant.parse("2027-03-10T18:00:00Z"));
        assertThat(time.today()).isEqualTo(LocalDate.of(2026, 12, 4));
        assertThat(time.currentMonth()).isEqualTo(YearMonth.of(2026, 12));
        assertThat(time.referenceDatePinned()).isTrue();
    }

    @Test
    void withoutReferenceDateTodayFollowsClockInBusinessZone() {
        // 01:30 UTC on 2027-01-01 is still 2026-12-31 in Sao Paulo (UTC-3).
        Clock clock = Clock.fixed(Instant.parse("2027-01-01T01:30:00Z"), ZoneOffset.UTC);
        TimeProvider time = new TimeProvider(clock, SAO_PAULO, null);

        assertThat(time.today()).isEqualTo(LocalDate.of(2026, 12, 31));
        assertThat(time.currentMonth()).isEqualTo(YearMonth.of(2026, 12));
        assertThat(time.now()).isEqualTo(Instant.parse("2027-01-01T01:30:00Z"));
        assertThat(time.referenceDatePinned()).isFalse();
    }
}
