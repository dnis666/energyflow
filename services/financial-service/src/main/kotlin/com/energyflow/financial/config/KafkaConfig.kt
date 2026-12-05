package com.energyflow.financial.config

import org.apache.kafka.common.TopicPartition
import org.slf4j.LoggerFactory
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.kafka.core.KafkaTemplate
import org.springframework.kafka.listener.CommonErrorHandler
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer
import org.springframework.kafka.listener.DefaultErrorHandler
import org.springframework.util.backoff.ExponentialBackOff

object Topics {
    const val CONTRACT_ACTIVATED = "energy.contract.activated.v1"
    const val CONTRACT_TERMINATED = "energy.contract.terminated.v1"
    const val CONSUMPTION_MEASURED = "energy.consumption.measured.v1"
    const val INVOICE_ISSUED = "financial.invoice.issued.v1"
    const val INVOICE_OVERDUE = "financial.invoice.overdue.v1"
    const val PAYMENT_CONFIRMED = "financial.payment.confirmed.v1"
    const val PAYMENT_FAILED = "financial.payment.failed.v1"

    fun dlq(topic: String) = "$topic.dlq"
}

@Configuration
class KafkaConfig {
    private val log = LoggerFactory.getLogger(KafkaConfig::class.java)

    @Bean
    fun kafkaErrorHandler(template: KafkaTemplate<String, String>): CommonErrorHandler {
        val recoverer = DeadLetterPublishingRecoverer(template) { record, ex ->
            log.error("sending record to DLQ topic={} offset={} cause={}", record.topic(), record.offset(), ex.message)
            TopicPartition(Topics.dlq(record.topic()), -1)
        }
        val backOff = ExponentialBackOff(500, 2.0).apply {
            maxInterval = 8_000
            maxAttempts = 4
        }
        return DefaultErrorHandler(recoverer, backOff)
    }
}
