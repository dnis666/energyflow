package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.domain.BusinessRuleException

data class PageResponse<T>(val items: List<T>, val page: Int, val size: Int, val total: Long)

data class PageQuery(val page: Int, val size: Int, val sortColumn: String, val descending: Boolean) {
    val offset: Long get() = page.toLong() * size
    val orderBy: String get() = "$sortColumn ${if (descending) "desc" else "asc"}"

    companion object {
        /** [allowed] maps public sort field names to SQL columns; anything else is rejected (no SQL injection via sort). */
        fun of(page: Int?, size: Int?, sort: String?, allowed: Map<String, String>, default: String): PageQuery {
            val p = page ?: 0
            val s = size ?: 20
            if (p < 0) throw BusinessRuleException("invalid-page", "page must be >= 0")
            if (s !in 1..200) throw BusinessRuleException("invalid-size", "size must be between 1 and 200")
            val raw = (sort?.takeIf { it.isNotBlank() } ?: default).split(",")
            val field = raw[0].trim()
            val column = allowed[field] ?: throw BusinessRuleException("invalid-sort", "cannot sort by '$field'; allowed: ${allowed.keys.joinToString()}")
            val desc = raw.getOrNull(1)?.trim()?.equals("desc", ignoreCase = true) ?: false
            return PageQuery(p, s, column, desc)
        }
    }
}
