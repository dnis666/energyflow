package com.energyflow.financial.adapters.`in`.web

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpStatus
import org.springframework.http.ProblemDetail
import org.springframework.stereotype.Component
import tools.jackson.databind.json.JsonMapper
import java.net.URI

object Problems {
    const val BASE = "https://energyflow.example/problems/"

    fun of(status: HttpStatus, code: String, title: String, detail: String?, instance: String?): ProblemDetail =
        ProblemDetail.forStatusAndDetail(status, detail ?: title).apply {
            type = URI.create(BASE + code)
            this.title = title
            if (instance != null) this.instance = URI.create(instance)
        }
}

@Component
class ProblemWriter(private val mapper: JsonMapper) {
    fun write(req: HttpServletRequest, res: HttpServletResponse, status: HttpStatus, code: String, title: String, detail: String?) {
        val problem = Problems.of(status, code, title, detail, req.requestURI)
        res.status = status.value()
        res.contentType = "application/problem+json"
        res.characterEncoding = "UTF-8"
        val body = linkedMapOf<String, Any?>(
            "type" to problem.type.toString(),
            "title" to problem.title,
            "status" to problem.status,
            "detail" to problem.detail,
            "instance" to problem.instance?.toString(),
        )
        res.writer.write(mapper.writeValueAsString(body))
    }
}
