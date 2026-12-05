package com.energyflow.financial.application

import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Component
import java.util.UUID

@Component
class DocumentNumbers(private val jdbc: JdbcClient) {
    fun next(orgId: UUID, prefix: String): Long =
        jdbc.sql(
            """insert into document_sequence (org_id, prefix, next_value) values (:org, :prefix, 2)
               on conflict (org_id, prefix) do update set next_value = document_sequence.next_value + 1
               returning next_value - 1""",
        ).param("org", orgId).param("prefix", prefix).query(Long::class.java).single()

    fun ensureAtLeast(orgId: UUID, prefix: String, nextValue: Long) {
        jdbc.sql(
            """insert into document_sequence (org_id, prefix, next_value) values (:org, :prefix, :next)
               on conflict (org_id, prefix) do update set next_value = greatest(document_sequence.next_value, excluded.next_value)""",
        ).param("org", orgId).param("prefix", prefix).param("next", nextValue).update()
    }
}
