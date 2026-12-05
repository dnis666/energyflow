package dev.energyflow.trading.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.energyflow.trading.shared.security.JwtSupport;
import dev.energyflow.trading.support.TestJwt;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtValidationException;

class JwtSupportTest {

    @Test
    void validTokenMapsRealmRolesToAuthorities() {
        var jwt = TestJwt.decoder().decode(TestJwt.token("u1", TestJwt.ORG_A, "ENERGY_TRADER", "AUDITOR"));
        var auth = JwtSupport.authenticationConverter().convert(jwt);
        assertThat(auth.getAuthorities()).extracting(GrantedAuthority::getAuthority)
                .containsExactlyInAnyOrder("ROLE_ENERGY_TRADER", "ROLE_AUDITOR");
        assertThat(auth.getName()).isEqualTo("u1");
    }

    @Test
    void rejectsWrongAudienceIssuerOrMissingOrg() {
        var decoder = TestJwt.decoder();
        assertThatThrownBy(() -> decoder.decode(TestJwt.build("u", TestJwt.ORG_A.toString(), "other-api", TestJwt.ISSUER)))
                .isInstanceOf(JwtValidationException.class);
        assertThatThrownBy(() -> decoder.decode(TestJwt.build("u", TestJwt.ORG_A.toString(), TestJwt.AUDIENCE, "http://evil")))
                .isInstanceOf(JwtValidationException.class);
        assertThatThrownBy(() -> decoder.decode(TestJwt.build("u", null, TestJwt.AUDIENCE, TestJwt.ISSUER)))
                .isInstanceOf(JwtValidationException.class);
        assertThatThrownBy(() -> decoder.decode(TestJwt.build("u", "not-a-uuid", TestJwt.AUDIENCE, TestJwt.ISSUER)))
                .isInstanceOf(JwtValidationException.class);
    }

    @Test
    void fallsBackToPreferredUsernameWhenSubIsMissing() {
        var jwt = org.springframework.security.oauth2.jwt.Jwt.withTokenValue("t").header("alg", "RS256")
                .claim("preferred_username", "trader").claim("realm_access", java.util.Map.of("roles", java.util.List.of("ENERGY_TRADER")))
                .build();
        assertThat(JwtSupport.subject(jwt)).isEqualTo("trader");
        assertThat(JwtSupport.authenticationConverter().convert(jwt).getName()).isEqualTo("trader");
        var anonymous = org.springframework.security.oauth2.jwt.Jwt.withTokenValue("t").header("alg", "RS256").claim("x", 1).build();
        assertThatThrownBy(() -> JwtSupport.subject(anonymous))
                .isInstanceOf(org.springframework.security.authentication.BadCredentialsException.class);
    }
}
