package com.energyflow.financial.config

import io.swagger.v3.oas.models.Components
import io.swagger.v3.oas.models.OpenAPI
import io.swagger.v3.oas.models.info.Info
import io.swagger.v3.oas.models.security.SecurityRequirement
import io.swagger.v3.oas.models.security.SecurityScheme
import io.swagger.v3.oas.models.servers.Server
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration

@Configuration
class OpenApiConfig {
    @Bean
    fun financialOpenApi(): OpenAPI =
        OpenAPI()
            .info(
                Info()
                    .title("EnergyFlow Financial Service")
                    .version("v1")
                    .description(
                        "Double-entry ledger, billing, receivables, payments, reconciliation and financial reporting. " +
                            "Monetary values are decimal strings with scale 2. Mutating endpoints require an Idempotency-Key header.",
                    ),
            )
            .addServersItem(Server().url("http://localhost:8081").description("local"))
            .components(Components().addSecuritySchemes("bearer", SecurityScheme().type(SecurityScheme.Type.HTTP).scheme("bearer").bearerFormat("JWT")))
            .addSecurityItem(SecurityRequirement().addList("bearer"))
}
