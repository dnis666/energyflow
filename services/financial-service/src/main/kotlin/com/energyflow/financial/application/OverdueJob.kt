package com.energyflow.financial.application

import org.slf4j.LoggerFactory
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import java.time.Clock
import java.time.LocalDate
import java.util.UUID

@Component
@ConditionalOnProperty(name = ["app.seed.enabled"], havingValue = "false", matchIfMissing = true)
class OverdueJob(private val receivables: ReceivablesService, private val clock: Clock) {
    private val log = LoggerFactory.getLogger(OverdueJob::class.java)

    @Scheduled(cron = "\${app.overdue-job.cron:0 15 1 * * *}", zone = "\${app.time-zone:America/Sao_Paulo}")
    fun run() {
        CorrelationId.with("overdue-job-" + UUID.randomUUID()) {
            val changed = receivables.markOverdue(null, LocalDate.now(clock), SystemActors.SCHEDULER)
            log.info("overdue job finished: {} invoices marked overdue", changed)
        }
    }
}
