package com.energyflow.financial.config

import org.springframework.boot.context.properties.ConfigurationProperties

@ConfigurationProperties("app")
data class AppProperties(
    val security: Security = Security(),
    val timeZone: String = "America/Sao_Paulo",
    val outbox: Outbox = Outbox(),
    val paymentProvider: PaymentProvider = PaymentProvider(),
    val seed: Seed = Seed(),
    val consumer: Consumer = Consumer(),
) {
    data class Security(
        val jwksUri: String = "http://localhost:8180/realms/energyflow/protocol/openid-connect/certs",
        val issuer: String = "http://localhost:8180/realms/energyflow",
        val audience: String = "energyflow-api",
    )

    data class Outbox(val enabled: Boolean = true, val pollIntervalMs: Long = 500, val batchSize: Int = 200)

    data class PaymentProvider(
        val webhookSecret: String = "local-dev-webhook-secret-change-me",
        val webhookUrl: String = "",
        val maxDeliveryAttempts: Int = 5,
        val initialBackoffMs: Long = 500,
    )

    data class Consumer(val missingTerms: Retry = Retry()) {
        data class Retry(val initialIntervalMs: Long = 1_000, val multiplier: Double = 2.0, val maxIntervalMs: Long = 30_000, val maxAttempts: Long = 12)
    }

    data class Seed(
        val enabled: Boolean = false,
        val dir: String = "../../data/seed",
        val profile: String = "dev",
        val exitOnComplete: Boolean = false,
    )
}
