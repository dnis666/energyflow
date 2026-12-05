package com.energyflow.financial.adapters.out.provider

import com.energyflow.financial.application.CorrelationId
import com.energyflow.financial.application.PaymentProviderPort
import com.energyflow.financial.application.ProviderCharge
import com.energyflow.financial.application.SimulatedOutcome
import com.energyflow.financial.config.AppProperties
import com.energyflow.financial.domain.Money
import com.energyflow.financial.domain.payments.PaymentMethod
import com.energyflow.financial.domain.payments.WebhookSignature
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.core.env.Environment
import org.springframework.http.MediaType
import org.springframework.stereotype.Component
import org.springframework.web.client.RestClient
import org.springframework.web.client.RestClientResponseException
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * In-process stand-in for a PSP (PIX/boleto). It issues charge references and payment codes and, when asked to
 * settle a charge, calls the service's webhook over HTTP with an HMAC-SHA256 signature, retrying with exponential
 * backoff on 5xx/IO errors like a real provider would. Nothing here touches a real bank.
 */
@Component
class SimulatedPaymentProvider(
    private val props: AppProperties,
    private val env: Environment,
    private val mapper: JsonMapper,
    private val clock: Clock,
    restClientBuilder: RestClient.Builder,
) : PaymentProviderPort {
    private val log = LoggerFactory.getLogger(SimulatedPaymentProvider::class.java)
    private val http = restClientBuilder.build()
    private val scheduler = Executors.newSingleThreadScheduledExecutor { Thread(it, "psp-simulator").apply { isDaemon = true } }

    override fun createCharge(amount: BigDecimal, method: PaymentMethod, description: String): ProviderCharge {
        val reference = "PSP-" + UUID.randomUUID().toString().replace("-", "").take(12).uppercase()
        val code = when (method) {
            PaymentMethod.PIX -> "00020126580014br.gov.bcb.pix0136${UUID.randomUUID()}5204000053039865406${Money.format(amount)}5802BR5925ENERGYFLOW SIMULADO6009SAO PAULO62070503***6304SIMU"
            PaymentMethod.BOLETO -> "34191.79001 01043.510047 91020.150008 0 ${(10_000_000_000L + amount.movePointRight(2).toLong()).toString().takeLast(14)}"
            PaymentMethod.TED -> throw IllegalArgumentException("TED is registered manually, not charged through the provider")
        }
        val ttlHours = if (method == PaymentMethod.PIX) 24L else 24L * 10
        return ProviderCharge(reference, code, Instant.now(clock).plus(ttlHours, ChronoUnit.HOURS))
    }

    override fun simulate(providerReference: String, outcome: SimulatedOutcome, amount: BigDecimal, failureReason: String?) {
        val payload = linkedMapOf<String, Any?>(
            "eventId" to UUID.randomUUID().toString(),
            "type" to if (outcome == SimulatedOutcome.PAID) "CHARGE_PAID" else "CHARGE_FAILED",
            "providerReference" to providerReference,
            "amount" to Money.format(amount),
            "occurredAt" to Instant.now(clock).truncatedTo(ChronoUnit.SECONDS).toString(),
            "failureReason" to failureReason,
        )
        val body = mapper.writeValueAsBytes(payload)
        val correlationId = CorrelationId.current()
        scheduler.schedule({ deliver(body, correlationId, 1) }, 200, TimeUnit.MILLISECONDS)
    }

    private fun webhookUrl(): String = props.paymentProvider.webhookUrl.ifBlank {
        "http://localhost:${env.getProperty("local.server.port") ?: env.getProperty("server.port", "8081")}/api/v1/financial/webhooks/payment-provider"
    }

    private fun deliver(body: ByteArray, correlationId: String, attempt: Int) {
        try {
            http.post().uri(webhookUrl())
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Provider-Signature", WebhookSignature.sign(props.paymentProvider.webhookSecret, body))
                .header(CorrelationId.HEADER, correlationId)
                .body(body)
                .retrieve()
                .toBodilessEntity()
            log.info("webhook delivered on attempt {}", attempt)
        } catch (ex: Exception) {
            val status = (ex as? RestClientResponseException)?.statusCode?.value()
            val retryable = status == null || status >= 500 || status == 409 || status == 429
            if (retryable && attempt < props.paymentProvider.maxDeliveryAttempts) {
                val delay = props.paymentProvider.initialBackoffMs * (1L shl (attempt - 1))
                log.warn("webhook delivery attempt {} failed (status {}), retrying in {} ms", attempt, status, delay)
                scheduler.schedule({ deliver(body, correlationId, attempt + 1) }, delay, TimeUnit.MILLISECONDS)
            } else {
                log.error("webhook delivery abandoned after {} attempts (status {})", attempt, status)
            }
        }
    }

    @PreDestroy
    fun shutdown() {
        scheduler.shutdown()
        scheduler.awaitTermination(5, TimeUnit.SECONDS)
    }
}
