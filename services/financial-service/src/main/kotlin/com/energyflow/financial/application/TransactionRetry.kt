package com.energyflow.financial.application

import jakarta.persistence.OptimisticLockException
import org.slf4j.LoggerFactory
import org.springframework.dao.CannotAcquireLockException
import org.springframework.dao.OptimisticLockingFailureException
import org.springframework.stereotype.Component
import org.springframework.transaction.support.TransactionTemplate
import java.util.concurrent.ThreadLocalRandom

/** Runs [block] in a new transaction, retrying on optimistic-lock conflicts with jittered exponential backoff. */
@Component
class TransactionRetry(private val tx: TransactionTemplate) {
    private val log = LoggerFactory.getLogger(TransactionRetry::class.java)

    fun <T> run(maxAttempts: Int = 8, block: () -> T): T {
        var attempt = 1
        while (true) {
            try {
                return tx.execute { block() } as T
            } catch (ex: Exception) {
                val retryable = ex is OptimisticLockingFailureException || ex is OptimisticLockException || ex is CannotAcquireLockException
                if (!retryable || attempt >= maxAttempts) throw ex
                val sleep = (10L shl (attempt - 1)).coerceAtMost(400) + ThreadLocalRandom.current().nextLong(10)
                log.debug("optimistic conflict, retrying attempt {} in {} ms", attempt + 1, sleep)
                Thread.sleep(sleep)
                attempt++
            }
        }
    }
}
