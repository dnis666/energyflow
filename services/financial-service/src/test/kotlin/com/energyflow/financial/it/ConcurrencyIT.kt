package com.energyflow.financial.it

import com.energyflow.financial.application.PaymentService
import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.payments.PaymentMethod
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import java.math.BigDecimal
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ConcurrencyIT : IntegrationTest() {
    @Autowired lateinit var payments: PaymentService

    @Test
    fun `parallel payments on one invoice never overpay and keep the ledger balanced`() {
        val invoice = issueInvoice(activateSaleContract(), mwh = "5.000") // 1000.00
        val threads = 12
        val start = CountDownLatch(1)
        val ok = AtomicInteger()
        val rejected = AtomicInteger()
        val unexpected = AtomicInteger()
        val pool = Executors.newFixedThreadPool(threads)
        repeat(threads) {
            pool.submit {
                start.await()
                try {
                    payments.registerManualPayment(caller(), invoice, BigDecimal("300.00"), PaymentMethod.TED, null, null)
                    ok.incrementAndGet()
                } catch (ex: BusinessRuleException) {
                    rejected.incrementAndGet()
                } catch (ex: Exception) {
                    unexpected.incrementAndGet()
                }
            }
        }
        start.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(120, TimeUnit.SECONDS))

        val paid = jdbc.sql("select paid_amount from invoice where id = :i").param("i", invoice).query(BigDecimal::class.java).single()
        val sumPayments = jdbc.sql("select coalesce(sum(amount), 0) from payment where invoice_id = :i").param("i", invoice).query(BigDecimal::class.java).single()
        assertEquals(0, unexpected.get(), "only business-rule rejections are expected")
        assertEquals(3, ok.get())
        assertEquals(threads - 3, rejected.get())
        assertEquals(BigDecimal("900.00"), paid)
        assertEquals(paid, sumPayments)
        assertTrue(paid <= BigDecimal("1000.00"))
        assertEquals(3, count("select count(*) from journal_entry where org_id = :o and source_type = 'PAYMENT_RECEIVED'", "o" to org))
        assertTrue(trialBalanced())
    }
}
