package com.energyflow.financial.seed

import com.energyflow.financial.config.AppProperties
import org.slf4j.LoggerFactory
import org.springframework.boot.ApplicationArguments
import org.springframework.boot.ApplicationRunner
import org.springframework.boot.SpringApplication
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.context.ConfigurableApplicationContext
import org.springframework.stereotype.Component
import java.nio.file.Path
import kotlin.system.exitProcess

@Component
@ConditionalOnProperty(name = ["app.seed.enabled"], havingValue = "true")
class SeedRunner(private val loader: SeedLoader, private val props: AppProperties, private val context: ConfigurableApplicationContext) : ApplicationRunner {
    private val log = LoggerFactory.getLogger(SeedRunner::class.java)

    override fun run(args: ApplicationArguments) {
        val dir = Path.of(props.seed.dir, props.seed.profile)
        val report = loader.load(dir)
        log.info("SEED REPORT profile={} elapsedMs={} rows={} journalEntriesPosted={} totalPosted={}",
            props.seed.profile, report.elapsedMs, report.counts, report.journalEntriesPosted, report.journalEntriesPosted.values.sum())
        if (props.seed.exitOnComplete) exitProcess(SpringApplication.exit(context, { 0 }))
    }
}
