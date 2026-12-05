package com.energyflow.financial.config

import com.energyflow.financial.adapters.`in`.web.ProblemWriter
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.core.convert.converter.Converter
import org.springframework.http.HttpMethod
import org.springframework.http.HttpStatus
import org.springframework.security.authentication.AbstractAuthenticationToken
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.core.GrantedAuthority
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator
import org.springframework.security.oauth2.jwt.Jwt
import org.springframework.security.oauth2.jwt.JwtClaimNames
import org.springframework.security.oauth2.jwt.JwtClaimValidator
import org.springframework.security.oauth2.jwt.JwtDecoder
import org.springframework.security.oauth2.jwt.JwtValidators
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter
import org.springframework.security.web.SecurityFilterChain

object Roles {
    const val READ = "hasAnyRole('FINANCIAL_ANALYST','ADMIN','EXECUTIVE','AUDITOR')"
    const val WRITE = "hasAnyRole('FINANCIAL_ANALYST','ADMIN')"
    const val AUDIT = "hasAnyRole('AUDITOR','ADMIN')"
}

@Configuration
@EnableMethodSecurity
class SecurityConfig(private val props: AppProperties, private val problems: ProblemWriter) {

    @Bean
    fun securityFilterChain(http: HttpSecurity): SecurityFilterChain {
        http
            .csrf { it.disable() }
            .sessionManagement { it.sessionCreationPolicy(SessionCreationPolicy.STATELESS) }
            .authorizeHttpRequests {
                it.requestMatchers("/actuator/health/**", "/actuator/health", "/actuator/prometheus", "/actuator/info").permitAll()
                it.requestMatchers("/api/v1/financial/openapi.json", "/api/v1/financial/openapi.json/**").permitAll()
                it.requestMatchers(HttpMethod.POST, "/api/v1/financial/webhooks/**").permitAll()
                it.requestMatchers("/api/v1/financial/**").authenticated()
                it.anyRequest().denyAll()
            }
            .oauth2ResourceServer { rs ->
                rs.jwt { it.jwtAuthenticationConverter(jwtAuthenticationConverter()) }
                rs.authenticationEntryPoint { req, res, _ -> problems.write(req, res, HttpStatus.UNAUTHORIZED, "unauthorized", "Authentication required", "A valid bearer token is required") }
            }
            .exceptionHandling {
                it.authenticationEntryPoint { req, res, _ -> problems.write(req, res, HttpStatus.UNAUTHORIZED, "unauthorized", "Authentication required", "A valid bearer token is required") }
                it.accessDeniedHandler { req, res, _ -> problems.write(req, res, HttpStatus.FORBIDDEN, "forbidden", "Forbidden", "Your role does not allow this operation") }
            }
        return http.build()
    }

    @Bean
    fun jwtDecoder(): JwtDecoder {
        val decoder = NimbusJwtDecoder.withJwkSetUri(props.security.jwksUri).build()
        val audience = JwtClaimValidator<Any>(JwtClaimNames.AUD) { aud ->
            when (aud) {
                is Collection<*> -> aud.contains(props.security.audience)
                is String -> aud == props.security.audience
                else -> false
            }
        }
        val orgId = JwtClaimValidator<Any>("org_id") { it is String && it.isNotBlank() }
        val subject = JwtClaimValidator<Any>(JwtClaimNames.SUB) { it is String && it.isNotBlank() }
        decoder.setJwtValidator(DelegatingOAuth2TokenValidator(JwtValidators.createDefaultWithIssuer(props.security.issuer), audience, orgId, subject))
        return decoder
    }

    @Bean
    fun jwtAuthenticationConverter(): Converter<Jwt, AbstractAuthenticationToken> {
        val converter = JwtAuthenticationConverter()
        converter.setPrincipalClaimName(JwtClaimNames.SUB)
        converter.setJwtGrantedAuthoritiesConverter(RealmRolesConverter())
        return converter
    }
}

class RealmRolesConverter : Converter<Jwt, Collection<GrantedAuthority>> {
    override fun convert(jwt: Jwt): Collection<GrantedAuthority> {
        val realmAccess = jwt.getClaimAsMap("realm_access") ?: return emptyList()
        val roles = realmAccess["roles"] as? Collection<*> ?: return emptyList()
        return roles.filterIsInstance<String>().map { SimpleGrantedAuthority("ROLE_$it") }
    }
}
