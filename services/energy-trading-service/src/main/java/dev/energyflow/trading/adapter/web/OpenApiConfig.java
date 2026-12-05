package dev.energyflow.trading.adapter.web;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import java.math.BigDecimal;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {

    static {
        SpringDocUtils.getConfig().replaceWithSchema(BigDecimal.class,
                new StringSchema().pattern("^-?\\d+\\.\\d+$").example("1234.56")
                        .description("Decimal as string: MWh scale 3, BRL scale 2, % scale 2"));
    }

    @Bean
    OpenAPI energyTradingOpenApi() {
        return new OpenAPI()
                .info(new Info().title("EnergyFlow energy-trading-service").version("v1")
                        .description("Contracts, consumption, simulated market (PLD) and portfolio analytics. "
                                + "Synthetic data only; PLD and IPCA are simulated, no CCEE integration. "
                                + "Errors use RFC 7807 problem+json."))
                .components(new Components().addSecuritySchemes("bearer",
                        new SecurityScheme().type(SecurityScheme.Type.HTTP).scheme("bearer").bearerFormat("JWT")))
                .addSecurityItem(new SecurityRequirement().addList("bearer"));
    }
}
