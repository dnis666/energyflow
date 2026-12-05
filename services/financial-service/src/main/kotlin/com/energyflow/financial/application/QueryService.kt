package com.energyflow.financial.application

import com.energyflow.financial.domain.NotFoundException
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.time.Clock
import java.time.LocalDate
import java.time.OffsetDateTime
import java.util.UUID

data class CustomerRow(val id: UUID, val legalName: String, val cnpj: String, val creditLimit: BigDecimal, val riskRating: String?, val status: String)

data class PaymentRow(
    val id: UUID, val invoiceId: UUID, val invoiceNumber: String, val customerId: UUID, val amount: BigDecimal, val feeAmount: BigDecimal,
    val method: String, val paidAt: OffsetDateTime, val providerReference: String, val reconciled: Boolean,
)

data class AuditRow(
    val id: Long, val actor: String, val action: String, val entityType: String, val entityId: String, val beforeHash: String?,
    val afterHash: String?, val correlationId: String?, val details: String?, val occurredAt: OffsetDateTime,
)

@Service
class QueryService(private val jdbc: JdbcClient, private val clock: Clock) {

    fun customers(orgId: UUID, q: String?, orderBy: String, limit: Int, offset: Long): Pair<List<CustomerRow>, Long> {
        val where = "org_id = :org" + (q?.let { " and (legal_name ilike :q or cnpj like :q)" } ?: "")
        val params = buildMap<String, Any> { put("org", orgId); q?.let { put("q", "%${it.trim()}%") } }
        val total = jdbc.sql("select count(*) from customer_account where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql("select id, legal_name, cnpj, credit_limit, risk_rating, status from customer_account where $where order by $orderBy, id limit :limit offset :offset")
            .params(params).param("limit", limit).param("offset", offset)
            .query { rs, _ -> CustomerRow(rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3), rs.getBigDecimal(4), rs.getString(5), rs.getString(6)) }.list()
        return rows to total
    }

    fun customer(orgId: UUID, id: UUID): CustomerRow =
        jdbc.sql("select id, legal_name, cnpj, credit_limit, risk_rating, status from customer_account where org_id = :org and id = :id")
            .param("org", orgId).param("id", id)
            .query { rs, _ -> CustomerRow(rs.getObject(1, UUID::class.java), rs.getString(2), rs.getString(3), rs.getBigDecimal(4), rs.getString(5), rs.getString(6)) }
            .optional().orElseThrow { NotFoundException("customer", id) }

    fun payments(orgId: UUID, invoiceId: UUID?, from: LocalDate?, to: LocalDate?, orderBy: String, limit: Int, offset: Long): Pair<List<PaymentRow>, Long> {
        val where = StringBuilder("p.org_id = :org")
        val params = mutableMapOf<String, Any>("org" to orgId)
        invoiceId?.let { where.append(" and p.invoice_id = :inv"); params["inv"] = it }
        from?.let { where.append(" and p.paid_at >= :from"); params["from"] = it.atStartOfDay(clock.zone).toOffsetDateTime() }
        to?.let { where.append(" and p.paid_at < :to"); params["to"] = it.plusDays(1).atStartOfDay(clock.zone).toOffsetDateTime() }
        val total = jdbc.sql("select count(*) from payment p where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql(
            """select p.id, p.invoice_id, i.number, p.customer_id, p.amount, p.fee_amount, p.method, p.paid_at, p.provider_reference, p.reconciled
               from payment p join invoice i on i.id = p.invoice_id where $where order by $orderBy, p.id limit :limit offset :offset""",
        ).params(params).param("limit", limit).param("offset", offset).query { rs, _ ->
            PaymentRow(
                rs.getObject(1, UUID::class.java), rs.getObject(2, UUID::class.java), rs.getString(3), rs.getObject(4, UUID::class.java),
                rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getString(7), rs.getObject(8, OffsetDateTime::class.java), rs.getString(9), rs.getBoolean(10),
            )
        }.list()
        return rows to total
    }

    fun charges(orgId: UUID, invoiceId: UUID): List<Map<String, Any?>> =
        jdbc.sql("select id, amount, method, status, provider_reference, failure_reason, created_at from payment_charge where org_id = :org and invoice_id = :inv order by created_at")
            .param("org", orgId).param("inv", invoiceId).query { rs, _ ->
                mapOf(
                    "id" to rs.getObject(1, UUID::class.java), "amount" to rs.getBigDecimal(2).toPlainString(), "method" to rs.getString(3),
                    "status" to rs.getString(4), "providerReference" to rs.getString(5), "failureReason" to rs.getString(6),
                    "createdAt" to rs.getObject(7, OffsetDateTime::class.java).toInstant().toString(),
                )
            }.list()

    fun attempts(orgId: UUID, invoiceId: UUID): List<Map<String, Any?>> =
        jdbc.sql("select id, amount, method, attempted_at, status, failure_reason, provider_reference from payment_attempt where org_id = :org and invoice_id = :inv order by attempted_at")
            .param("org", orgId).param("inv", invoiceId).query { rs, _ ->
                mapOf(
                    "id" to rs.getObject(1, UUID::class.java), "amount" to rs.getBigDecimal(2).toPlainString(), "method" to rs.getString(3),
                    "attemptedAt" to rs.getObject(4, OffsetDateTime::class.java).toInstant().toString(), "status" to rs.getString(5),
                    "failureReason" to rs.getString(6), "providerReference" to rs.getString(7),
                )
            }.list()

    fun audit(orgId: UUID, entityType: String?, entityId: String?, action: String?, limit: Int, offset: Long): Pair<List<AuditRow>, Long> {
        val where = StringBuilder("org_id = :org")
        val params = mutableMapOf<String, Any>("org" to orgId)
        entityType?.let { where.append(" and entity_type = :type"); params["type"] = it }
        entityId?.let { where.append(" and entity_id = :eid"); params["eid"] = it }
        action?.let { where.append(" and action = :action"); params["action"] = it }
        val total = jdbc.sql("select count(*) from audit_log where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql(
            "select id, actor, action, entity_type, entity_id, before_hash, after_hash, correlation_id, details, occurred_at from audit_log where $where order by id desc limit :limit offset :offset",
        ).params(params).param("limit", limit).param("offset", offset).query { rs, _ ->
            AuditRow(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getString(6), rs.getString(7),
                rs.getString(8), rs.getString(9), rs.getObject(10, OffsetDateTime::class.java),
            )
        }.list()
        return rows to total
    }

    fun billingSchedule(orgId: UUID, contractId: UUID?, status: String?, limit: Int, offset: Long): Pair<List<Map<String, Any?>>, Long> {
        val where = StringBuilder("org_id = :org")
        val params = mutableMapOf<String, Any>("org" to orgId)
        contractId?.let { where.append(" and contract_id = :c"); params["c"] = it }
        status?.let { where.append(" and status = :s"); params["s"] = it }
        val total = jdbc.sql("select count(*) from billing_schedule where $where").params(params).query(Long::class.java).single()
        val rows = jdbc.sql(
            "select id, contract_id, customer_id, competence, planned_issue_date, planned_due_date, expected_amount, status, invoice_id from billing_schedule where $where order by planned_issue_date, id limit :limit offset :offset",
        ).params(params).param("limit", limit).param("offset", offset).query { rs, _ ->
            mapOf(
                "id" to rs.getObject(1, UUID::class.java), "contractId" to rs.getObject(2, UUID::class.java), "customerId" to rs.getObject(3, UUID::class.java),
                "competence" to rs.getString(4), "plannedIssueDate" to rs.getObject(5, LocalDate::class.java).toString(),
                "plannedDueDate" to rs.getObject(6, LocalDate::class.java).toString(), "expectedAmount" to rs.getBigDecimal(7).toPlainString(),
                "status" to rs.getString(8), "invoiceId" to rs.getObject(9, UUID::class.java),
            )
        }.list()
        return rows to total
    }
}
