package dev.energyflow.trading.config;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.util.StringUtils;

@Configuration(proxyBeanMethods = false)
public class ClockConfig {

    @Bean
    Clock clock(RulesProperties rules) {
        ZoneId zone = ZoneId.of(rules.zone());
        if (StringUtils.hasText(rules.referenceDate())) {
            LocalDate date = LocalDate.parse(rules.referenceDate());
            return Clock.fixed(date.atTime(LocalTime.of(12, 0)).atZone(zone).toInstant(), zone);
        }
        return Clock.system(zone);
    }
}
