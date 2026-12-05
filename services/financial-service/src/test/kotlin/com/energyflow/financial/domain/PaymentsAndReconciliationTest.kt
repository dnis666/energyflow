package com.energyflow.financial.domain

import com.energyflow.financial.domain.payments.PaymentMethod
import com.energyflow.financial.domain.payments.ProviderFees
import com.energyflow.financial.domain.payments.WebhookSignature
import com.energyflow.financial.domain.reconciliation.LedgerPayment
import com.energyflow.financial.domain.reconciliation.Reconciler
import com.energyflow.financial.domain.reconciliation.ReconciliationResult
import com.energyflow.financial.domain.reconciliation.StatementLine
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class PaymentsAndReconciliationTest {

    @Test
    fun `provider fee table`() {
        assertEquals(BigDecimal("102.28"), ProviderFees.feeFor(PaymentMethod.PIX, BigDecimal("51138.99")))
        assertEquals(BigDecimal("150.00"), ProviderFees.feeFor(PaymentMethod.PIX, BigDecimal("500000.00")))
        assertEquals(BigDecimal("2.89"), ProviderFees.feeFor(PaymentMethod.BOLETO, BigDecimal("1.00")))
        assertEquals(BigDecimal("9.90"), ProviderFees.feeFor(PaymentMethod.TED, BigDecimal("1.00")))
    }

    @Test
    fun `webhook signature round trip and tamper detection`() {
        val body = """{"eventId":"1","amount":"10.00"}""".toByteArray()
        val sig = WebhookSignature.sign("secret", body)
        assertTrue(sig.startsWith("sha256="))
        assertTrue(WebhookSignature.verify("secret", body, sig))
        assertTrue(WebhookSignature.verify("secret", body, sig.uppercase().replace("SHA256=", "sha256=")))
        assertFalse(WebhookSignature.verify("other", body, sig))
        assertFalse(WebhookSignature.verify("secret", """{"eventId":"1","amount":"99.00"}""".toByteArray(), sig))
        assertFalse(WebhookSignature.verify("secret", body, null))
        assertFalse(WebhookSignature.verify("secret", body, ""))
    }

    @Test
    fun `reconciler classifies matched, mismatch, missing on each side`() {
        val p1 = LedgerPayment(UUID.randomUUID(), "A", BigDecimal("10.00"))
        val p2 = LedgerPayment(UUID.randomUUID(), "B", BigDecimal("20.00"))
        val p3 = LedgerPayment(UUID.randomUUID(), "C", BigDecimal("30.00"))
        val items = Reconciler.reconcile(
            listOf(p1, p2, p3),
            listOf(StatementLine("A", BigDecimal("10.0")), StatementLine("B", BigDecimal("19.90")), StatementLine("X", BigDecimal("5.00"))),
        )
        val byRef = items.associateBy { it.providerReference }
        assertEquals(ReconciliationResult.MATCHED, byRef.getValue("A").result)
        assertEquals(ReconciliationResult.AMOUNT_MISMATCH, byRef.getValue("B").result)
        assertEquals(ReconciliationResult.MISSING_AT_PROVIDER, byRef.getValue("C").result)
        assertEquals(ReconciliationResult.MISSING_IN_LEDGER, byRef.getValue("X").result)
        assertEquals(4, items.size)
    }

    @Test
    fun `split provider lines for one reference are summed`() {
        val p = LedgerPayment(UUID.randomUUID(), "A", BigDecimal("10.00"))
        val items = Reconciler.reconcile(listOf(p), listOf(StatementLine("A", BigDecimal("4.00")), StatementLine("A", BigDecimal("6.00"))))
        assertEquals(ReconciliationResult.MATCHED, items.single().result)
    }
}
