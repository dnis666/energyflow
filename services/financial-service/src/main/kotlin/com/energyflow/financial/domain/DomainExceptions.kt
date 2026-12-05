package com.energyflow.financial.domain

open class DomainException(val code: String, message: String) : RuntimeException(message)

class NotFoundException(entity: String, id: Any) : DomainException("not-found", "$entity $id not found")

class ConflictException(code: String, message: String) : DomainException(code, message)

class BusinessRuleException(code: String, message: String) : DomainException(code, message)
