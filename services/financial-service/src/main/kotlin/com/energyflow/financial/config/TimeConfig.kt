package com.energyflow.financial.config

import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import java.time.Clock
import java.time.ZoneId

@Configuration
class TimeConfig {
    @Bean
    fun clock(props: AppProperties): Clock = Clock.system(ZoneId.of(props.timeZone))
}
