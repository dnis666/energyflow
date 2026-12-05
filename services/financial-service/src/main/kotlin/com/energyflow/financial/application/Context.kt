package com.energyflow.financial.application

import org.slf4j.MDC
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken
import org.springframework.security.access.AccessDeniedException
import java.util.UUID

object CorrelationId {
    const val HEADER = "X-Correlation-Id"
    const val MDC_KEY = "correlationId"

    fun current(): String = MDC.get(MDC_KEY) ?: UUID.randomUUID().toString().also { MDC.put(MDC_KEY, it) }

    fun <T> with(id: String, block: () -> T): T {
        val previous = MDC.get(MDC_KEY)
        MDC.put(MDC_KEY, id)
        try {
            return block()
        } finally {
            if (previous == null) MDC.remove(MDC_KEY) else MDC.put(MDC_KEY, previous)
        }
    }
}

/** Authenticated caller. The tenant comes from the token's `org_id` claim and the user identity from `sub`, never from the request. */
data class Caller(val orgId: UUID, val userId: String, val roles: Set<String>) {
    companion object {
        fun current(): Caller {
            val auth = SecurityContextHolder.getContext().authentication as? JwtAuthenticationToken
                ?: throw AccessDeniedException("no authenticated caller")
            val org = auth.token.getClaimAsString("org_id")?.let { runCatching { UUID.fromString(it) }.getOrNull() }
                ?: throw AccessDeniedException("token has no valid org_id claim")
            val userId = auth.token.subject?.takeIf { it.isNotBlank() } ?: throw AccessDeniedException("token has no sub claim")
            return Caller(org, userId, auth.authorities.mapNotNull { it.authority?.removePrefix("ROLE_") }.toSet())
        }

        fun currentOrNull(): Caller? = runCatching { current() }.getOrNull()
    }
}

object SystemActors {
    const val KAFKA = "system:kafka-consumer"
    const val SCHEDULER = "system:scheduler"
    const val PROVIDER = "provider:simulated-psp"
    const val SEED = "system:seed-loader"
}
