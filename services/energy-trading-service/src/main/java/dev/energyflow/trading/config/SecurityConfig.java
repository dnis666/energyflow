package dev.energyflow.trading.config;

import dev.energyflow.trading.shared.error.ProblemHandler;
import dev.energyflow.trading.shared.security.JwtSupport;
import dev.energyflow.trading.shared.security.Roles;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.web.SecurityFilterChain;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
public class SecurityConfig {

    private static final String API = "/api/v1/energy";

    @Bean
    SecurityFilterChain api(HttpSecurity http, JsonMapper jsonMapper) throws Exception {
        http.csrf(c -> c.disable())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/actuator/health/**", "/actuator/health", "/actuator/prometheus", "/actuator/info").permitAll()
                        .requestMatchers(API + "/openapi.json", API + "/openapi.json/**", API + "/swagger-ui.html",
                                API + "/swagger-ui/**", "/v3/api-docs/**", "/error").permitAll()
                        .requestMatchers(HttpMethod.POST, API + "/market/scenarios").hasAnyRole(Roles.READERS)
                        .requestMatchers(HttpMethod.POST, API + "/contracts/*/approve", API + "/contracts/*/reject")
                        .hasAnyRole(Roles.APPROVERS)
                        .requestMatchers(HttpMethod.GET, API + "/**").hasAnyRole(Roles.READERS)
                        .requestMatchers(HttpMethod.POST, API + "/**").hasAnyRole(Roles.WRITERS)
                        .requestMatchers(HttpMethod.PUT, API + "/**").hasAnyRole(Roles.WRITERS)
                        .requestMatchers(HttpMethod.PATCH, API + "/**").hasAnyRole(Roles.WRITERS)
                        .requestMatchers(HttpMethod.DELETE, API + "/**").hasAnyRole(Roles.WRITERS)
                        .anyRequest().denyAll())
                .oauth2ResourceServer(o -> o
                        .jwt(j -> j.jwtAuthenticationConverter(JwtSupport.authenticationConverter()))
                        .authenticationEntryPoint((req, res, ex) -> write(jsonMapper, req, res, HttpStatus.UNAUTHORIZED,
                                "unauthorized", "Missing or invalid bearer token"))
                        .accessDeniedHandler((req, res, ex) -> write(jsonMapper, req, res, HttpStatus.FORBIDDEN,
                                "forbidden", "The caller's roles do not allow this operation")))
                .exceptionHandling(e -> e
                        .authenticationEntryPoint((req, res, ex) -> write(jsonMapper, req, res, HttpStatus.UNAUTHORIZED,
                                "unauthorized", "Missing or invalid bearer token"))
                        .accessDeniedHandler((req, res, ex) -> write(jsonMapper, req, res, HttpStatus.FORBIDDEN,
                                "forbidden", "The caller's roles do not allow this operation")));
        return http.build();
    }

    @Bean
    JwtDecoder jwtDecoder(SecurityProperties props) {
        return JwtSupport.withValidators(NimbusJwtDecoder.withJwkSetUri(props.jwksUri()).build(), props.issuer(),
                props.audience());
    }

    private static void write(JsonMapper mapper, HttpServletRequest req, HttpServletResponse res, HttpStatus status,
                              String type, String detail) throws IOException {
        ProblemDetail pd = ProblemHandler.problem(status, type, status.getReasonPhrase(), detail, req.getRequestURI());
        res.setStatus(status.value());
        res.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        if (status == HttpStatus.UNAUTHORIZED) {
            res.setHeader("WWW-Authenticate", "Bearer");
        }
        mapper.writeValue(res.getOutputStream(), pd);
    }
}
