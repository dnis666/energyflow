package com.energyflow.financial.application

import com.energyflow.financial.domain.payments.PaymentMethod
import java.math.BigDecimal
import java.time.Instant

data class ProviderCharge(val providerReference: String, val paymentCode: String, val expiresAt: Instant)

enum class SimulatedOutcome { PAID, FAILED }

/** Outbound port to the payment service provider (PSP). The only adapter is an in-process simulator. */
interface PaymentProviderPort {
    fun createCharge(amount: BigDecimal, method: PaymentMethod, description: String): ProviderCharge

    /** Asks the provider to settle (or fail) a charge; the outcome arrives later through the signed webhook. */
    fun simulate(providerReference: String, outcome: SimulatedOutcome, amount: BigDecimal, failureReason: String?)
}
