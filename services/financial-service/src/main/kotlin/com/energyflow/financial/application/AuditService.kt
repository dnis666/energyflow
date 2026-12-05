package com.energyflow.financial.application

import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import tools.jackson.databind.json.JsonMapper
import java.security.MessageDigest
import java.util.UUID

@Service
class AuditService(private val jdbc: JdbcClient, private val mapper: JsonMapper) {

    fun record(orgId: UUID, actor: String, action: String, entityType: String, entityId: Any, before: Any?, after: Any?, details: Map<String, Any?>? = null) {
        jdbc.sql(
            """insert into audit_log (org_id, actor, action, entity_type, entity_id, before_hash, after_hash, correlation_id, details)
               values (:org, :actor, :action, :type, :id, :before, :after, :corr, :details)""",
        )
            .param("org", orgId).param("actor", actor).param("action", action).param("type", entityType)
            .param("id", entityId.toString()).param("before", hash(before)).param("after", hash(after))
            .param("corr", CorrelationId.current())
            .param("details", details?.let { mapper.writeValueAsString(it) })
            .update()
    }

    fun hash(value: Any?): String? {
        if (value == null) return null
        val json = mapper.writeValueAsString(value)
        return MessageDigest.getInstance("SHA-256").digest(json.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
