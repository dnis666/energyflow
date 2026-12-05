package com.energyflow.financial.domain

import java.math.BigDecimal
import java.math.RoundingMode

object Money {
    const val SCALE = 2
    val ROUNDING: RoundingMode = RoundingMode.HALF_EVEN
    val ZERO: BigDecimal = BigDecimal.ZERO.setScale(SCALE)

    fun of(value: String): BigDecimal = BigDecimal(value).setScale(SCALE, ROUNDING)

    fun of(value: Long): BigDecimal = BigDecimal.valueOf(value).setScale(SCALE, ROUNDING)

    fun format(value: BigDecimal): String = value.setScale(SCALE, ROUNDING).toPlainString()
}

fun BigDecimal.money(): BigDecimal = setScale(Money.SCALE, Money.ROUNDING)

fun BigDecimal.isPositive(): Boolean = signum() > 0

fun Iterable<BigDecimal>.sumMoney(): BigDecimal = fold(Money.ZERO) { acc, v -> acc + v }.money()

object Energy {
    const val SCALE = 3

    fun of(value: String): BigDecimal = BigDecimal(value).setScale(SCALE, RoundingMode.HALF_EVEN)

    fun format(value: BigDecimal): String = value.setScale(SCALE, RoundingMode.HALF_EVEN).toPlainString()
}
