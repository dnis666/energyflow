package com.energyflow.financial.domain.payments

import com.energyflow.financial.domain.money
import java.math.BigDecimal
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

enum class PaymentMethod { PIX, BOLETO, TED }

enum class ChargeStatus { PENDING, CONFIRMED, FAILED, REJECTED }

/** Fee table of the simulated payment provider (same table used to generate the seed dataset). */
object ProviderFees {
    private val PIX_RATE = BigDecimal("0.002")
    private val PIX_CAP = BigDecimal("150.00")
    private val BOLETO_FEE = BigDecimal("2.89")
    private val TED_FEE = BigDecimal("9.90")

    fun feeFor(method: PaymentMethod, amount: BigDecimal): BigDecimal = when (method) {
        PaymentMethod.PIX -> (amount * PIX_RATE).money().min(PIX_CAP)
        PaymentMethod.BOLETO -> BOLETO_FEE
        PaymentMethod.TED -> TED_FEE
    }
}

object WebhookSignature {
    private const val ALGORITHM = "HmacSHA256"
    const val PREFIX = "sha256="

    fun sign(secret: String, body: ByteArray): String {
        val mac = Mac.getInstance(ALGORITHM)
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), ALGORITHM))
        return PREFIX + mac.doFinal(body).joinToString("") { "%02x".format(it) }
    }

    fun verify(secret: String, body: ByteArray, header: String?): Boolean {
        if (header.isNullOrBlank()) return false
        val expected = sign(secret, body).toByteArray(Charsets.UTF_8)
        return MessageDigest.isEqual(expected, header.trim().lowercase().toByteArray(Charsets.UTF_8))
    }
}
