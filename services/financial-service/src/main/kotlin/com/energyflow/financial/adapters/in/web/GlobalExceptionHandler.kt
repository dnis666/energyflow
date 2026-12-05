package com.energyflow.financial.adapters.`in`.web

import com.energyflow.financial.domain.BusinessRuleException
import com.energyflow.financial.domain.ConflictException
import com.energyflow.financial.domain.DomainException
import com.energyflow.financial.domain.NotFoundException
import jakarta.servlet.http.HttpServletRequest
import org.slf4j.LoggerFactory
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.dao.OptimisticLockingFailureException
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.HttpStatusCode
import org.springframework.http.ProblemDetail
import org.springframework.http.ResponseEntity
import org.springframework.security.access.AccessDeniedException
import org.springframework.web.bind.MethodArgumentNotValidException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice
import org.springframework.web.context.request.WebRequest
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler

@RestControllerAdvice
class GlobalExceptionHandler : ResponseEntityExceptionHandler() {
    private val log = LoggerFactory.getLogger(GlobalExceptionHandler::class.java)

    private fun problem(status: HttpStatus, code: String, title: String, detail: String?, req: HttpServletRequest): ResponseEntity<ProblemDetail> =
        ResponseEntity.status(status).contentType(org.springframework.http.MediaType.APPLICATION_PROBLEM_JSON)
            .body(Problems.of(status, code, title, detail, req.requestURI))

    @ExceptionHandler(NotFoundException::class)
    fun notFound(ex: NotFoundException, req: HttpServletRequest) = problem(HttpStatus.NOT_FOUND, ex.code, "Resource not found", ex.message, req)

    @ExceptionHandler(ConflictException::class)
    fun conflict(ex: ConflictException, req: HttpServletRequest) = problem(HttpStatus.CONFLICT, ex.code, "Conflict", ex.message, req)

    @ExceptionHandler(BusinessRuleException::class)
    fun rule(ex: BusinessRuleException, req: HttpServletRequest) = problem(HttpStatus.UNPROCESSABLE_CONTENT, ex.code, "Business rule violation", ex.message, req)

    @ExceptionHandler(DomainException::class)
    fun domain(ex: DomainException, req: HttpServletRequest) = problem(HttpStatus.UNPROCESSABLE_CONTENT, ex.code, "Business rule violation", ex.message, req)

    @ExceptionHandler(AccessDeniedException::class)
    fun denied(ex: AccessDeniedException, req: HttpServletRequest) = problem(HttpStatus.FORBIDDEN, "forbidden", "Forbidden", "Your role does not allow this operation", req)

    @ExceptionHandler(OptimisticLockingFailureException::class)
    fun optimistic(ex: OptimisticLockingFailureException, req: HttpServletRequest) =
        problem(HttpStatus.CONFLICT, "concurrent-modification", "Conflict", "The resource was modified concurrently; retry the request", req)

    @ExceptionHandler(DataIntegrityViolationException::class)
    fun integrity(ex: DataIntegrityViolationException, req: HttpServletRequest): ResponseEntity<ProblemDetail> {
        log.warn("data integrity violation: {}", ex.mostSpecificCause.message)
        return problem(HttpStatus.CONFLICT, "integrity-violation", "Conflict", "The request conflicts with existing data", req)
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException::class)
    fun typeMismatch(ex: MethodArgumentTypeMismatchException, req: HttpServletRequest) =
        problem(HttpStatus.BAD_REQUEST, "invalid-parameter", "Invalid parameter", "parameter '${ex.name}' has an invalid value", req)

    @ExceptionHandler(IllegalArgumentException::class)
    fun illegal(ex: IllegalArgumentException, req: HttpServletRequest) =
        problem(HttpStatus.BAD_REQUEST, "invalid-request", "Invalid request", ex.message, req)

    @ExceptionHandler(Exception::class)
    fun unexpected(ex: Exception, req: HttpServletRequest): ResponseEntity<ProblemDetail> {
        log.error("unexpected error on {} {}", req.method, req.requestURI, ex)
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "internal-error", "Internal error", "An unexpected error occurred", req)
    }

    override fun handleMethodArgumentNotValid(ex: MethodArgumentNotValidException, headers: HttpHeaders, status: HttpStatusCode, request: WebRequest): ResponseEntity<Any>? {
        val pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Request validation failed")
        pd.type = java.net.URI.create(Problems.BASE + "validation-error")
        pd.title = "Validation error"
        pd.setProperty("errors", ex.bindingResult.fieldErrors.map { mapOf("field" to it.field, "message" to (it.defaultMessage ?: "invalid")) })
        return ResponseEntity.badRequest().contentType(org.springframework.http.MediaType.APPLICATION_PROBLEM_JSON).body(pd)
    }
}
