package com.energyflow.financial.domain

import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter

object Competence {
    private val FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM")

    fun parse(value: String): YearMonth =
        runCatching { YearMonth.parse(value, FORMAT) }
            .getOrElse { throw BusinessRuleException("invalid-competence", "competence must be YYYY-MM, got '$value'") }

    fun format(value: YearMonth): String = value.format(FORMAT)

    fun of(date: LocalDate): String = format(YearMonth.from(date))

    fun range(from: YearMonth, to: YearMonth): List<YearMonth> {
        if (to.isBefore(from)) return emptyList()
        return generateSequence(from) { it.plusMonths(1) }.takeWhile { !it.isAfter(to) }.toList()
    }
}
