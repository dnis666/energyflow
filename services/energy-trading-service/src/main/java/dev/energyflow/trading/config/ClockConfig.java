package dev.energyflow.trading.config;

import dev.energyflow.trading.application.TimeProvider;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.util.StringUtils;

/**
 * Two notions of time.
 * <ul>
 *   <li>Instant clock: always the real UTC clock. Every persisted or published timestamp comes from it, so
 *       consecutive changes stay strictly ordered.</li>
 *   <li>Business date: "today" for lifecycle, expiry, measurement and dashboard windows. It is REFERENCE_DATE when
 *       set (to line the service up with the synthetic dataset), otherwise the current date in the business zone.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class ClockConfig {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    TimeProvider timeProvider(Clock clock, RulesProperties rules) {
        LocalDate reference = StringUtils.hasText(rules.referenceDate()) ? LocalDate.parse(rules.referenceDate()) : null;
        return new TimeProvider(clock, ZoneId.of(rules.zone()), reference);
    }
}
