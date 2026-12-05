package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.application.Caller
import jakarta.servlet.FilterChain
import jakarta.servlet.ReadListener
import jakarta.servlet.ServletInputStream
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletRequestWrapper
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpStatus
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.util.ContentCachingResponseWrapper
import java.io.BufferedReader
import java.io.ByteArrayInputStream
import java.io.InputStreamReader
import java.security.MessageDigest
import java.time.OffsetDateTime
import java.util.UUID

/**
 * Enforces `Idempotency-Key` on mutating financial endpoints. The key is scoped by tenant; the stored request hash covers
 * method, path, query and body. Same key + same request replays the stored response; same key + different request -> 422.
 * Registered after the Spring Security filter chain so the tenant is known.
 */
@Component
class IdempotencyFilter(private val jdbc: JdbcClient, private val problems: ProblemWriter) : OncePerRequestFilter() {
    companion object {
        const val HEADER = "Idempotency-Key"
        private val MUTATING = setOf("POST", "PUT", "PATCH", "DELETE")
        private const val STALE_AFTER_SECONDS = 120L
    }

    override fun shouldNotFilter(request: HttpServletRequest): Boolean =
        request.method !in MUTATING || !request.requestURI.startsWith("/api/v1/financial/") || request.requestURI.startsWith("/api/v1/financial/webhooks/")

    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val caller = Caller.currentOrNull()
        if (caller == null) {
            chain.doFilter(request, response)
            return
        }
        val key = request.getHeader(HEADER)?.trim()
        if (key.isNullOrEmpty() || key.length > 128) {
            problems.write(request, response, HttpStatus.BAD_REQUEST, "idempotency-key-required", "Idempotency-Key required",
                "Mutating financial endpoints require an Idempotency-Key header (1-128 chars)")
            return
        }
        val cached = CachedBodyRequest(request)
        val hash = sha256(request.method, request.requestURI, request.queryString ?: "", cached.body)

        val claimed = claim(caller.orgId, key, hash, request)
        if (!claimed) {
            val existing = jdbc.sql("select request_hash, state, response_status, response_body, content_type, created_at from idempotency_key where org_id = :org and idem_key = :key")
                .param("org", caller.orgId).param("key", key)
                .query { rs, _ -> Stored(rs.getString(1), rs.getString(2), rs.getObject(3) as Int?, rs.getString(4), rs.getString(5), rs.getObject(6, OffsetDateTime::class.java)) }
                .optional().orElse(null)
            when {
                existing == null -> { doFilterInternal(request, response, chain); return }
                existing.hash != hash -> {
                    problems.write(request, response, HttpStatus.UNPROCESSABLE_CONTENT, "idempotency-key-reused", "Idempotency-Key reused",
                        "This Idempotency-Key was already used with a different request")
                    return
                }
                existing.state == "COMPLETED" -> {
                    response.status = existing.status ?: 200
                    existing.contentType?.let { response.contentType = it }
                    response.setHeader("Idempotent-Replayed", "true")
                    response.characterEncoding = "UTF-8"
                    existing.body?.let { response.writer.write(it) }
                    return
                }
                existing.createdAt.isAfter(OffsetDateTime.now().minusSeconds(STALE_AFTER_SECONDS)) -> {
                    problems.write(request, response, HttpStatus.CONFLICT, "idempotency-in-progress", "Request in progress",
                        "A request with this Idempotency-Key is still being processed")
                    return
                }
                else -> {
                    val taken = jdbc.sql("update idempotency_key set created_at = now() where org_id = :org and idem_key = :key and state = 'IN_PROGRESS' and created_at = :at")
                        .param("org", caller.orgId).param("key", key).param("at", existing.createdAt).update()
                    if (taken == 0) {
                        problems.write(request, response, HttpStatus.CONFLICT, "idempotency-in-progress", "Request in progress", "A request with this Idempotency-Key is still being processed")
                        return
                    }
                }
            }
        }

        val wrapped = ContentCachingResponseWrapper(response)
        try {
            chain.doFilter(cached, wrapped)
        } catch (ex: Exception) {
            release(caller.orgId, key)
            throw ex
        }
        if (wrapped.status >= 500) {
            release(caller.orgId, key)
        } else {
            jdbc.sql("update idempotency_key set state = 'COMPLETED', response_status = :s, response_body = :b, content_type = :ct where org_id = :org and idem_key = :key")
                .param("s", wrapped.status).param("b", String(wrapped.contentAsByteArray, Charsets.UTF_8)).param("ct", wrapped.contentType)
                .param("org", caller.orgId).param("key", key).update()
        }
        wrapped.copyBodyToResponse()
    }

    private data class Stored(val hash: String, val state: String, val status: Int?, val body: String?, val contentType: String?, val createdAt: OffsetDateTime)

    private fun claim(org: UUID, key: String, hash: String, request: HttpServletRequest): Boolean =
        jdbc.sql(
            """insert into idempotency_key (org_id, idem_key, request_hash, method, path, state) values (:org, :key, :hash, :method, :path, 'IN_PROGRESS')
               on conflict (org_id, idem_key) do nothing""",
        ).param("org", org).param("key", key).param("hash", hash).param("method", request.method).param("path", request.requestURI).update() == 1

    private fun release(org: UUID, key: String) {
        jdbc.sql("delete from idempotency_key where org_id = :org and idem_key = :key and state = 'IN_PROGRESS'").param("org", org).param("key", key).update()
    }

    private fun sha256(vararg parts: Any): String {
        val md = MessageDigest.getInstance("SHA-256")
        parts.forEach {
            when (it) {
                is ByteArray -> md.update(it)
                else -> md.update(it.toString().toByteArray())
            }
            md.update(0)
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private class CachedBodyRequest(request: HttpServletRequest) : HttpServletRequestWrapper(request) {
        val body: ByteArray = request.inputStream.readAllBytes()

        override fun getInputStream(): ServletInputStream {
            val stream = ByteArrayInputStream(body)
            return object : ServletInputStream() {
                override fun read(): Int = stream.read()
                override fun read(b: ByteArray, off: Int, len: Int): Int = stream.read(b, off, len)
                override fun isFinished(): Boolean = stream.available() == 0
                override fun isReady(): Boolean = true
                override fun setReadListener(listener: ReadListener?) = throw UnsupportedOperationException()
            }
        }

        override fun getReader(): BufferedReader = BufferedReader(InputStreamReader(inputStream, characterEncoding ?: "UTF-8"))
    }
}
