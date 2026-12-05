package com.energyflow.financial.application

import tools.jackson.databind.JsonNode

fun JsonNode.str(field: String): String? {
    val n = get(field) ?: return null
    if (n.isNull || n.isMissingNode) return null
    return if (n.isValueNode) n.asString() else n.toString()
}

fun JsonNode.req(field: String): String = str(field)?.takeIf { it.isNotBlank() } ?: throw IllegalArgumentException("missing field '$field'")
