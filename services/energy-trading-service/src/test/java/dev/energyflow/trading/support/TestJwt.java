package dev.energyflow.trading.support;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import dev.energyflow.trading.shared.security.JwtSupport;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/** Mints RS256 tokens shaped like the Keycloak ones, signed by an in-memory key. */
public final class TestJwt {

    public static final String ISSUER = "http://localhost:8180/realms/energyflow";
    public static final String AUDIENCE = "energyflow-api";
    public static final UUID ORG_A = UUID.fromString("0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001");
    public static final UUID ORG_B = UUID.fromString("0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0002");
    private static final KeyPair KEYS;

    static {
        try {
            KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
            gen.initialize(2048);
            KEYS = gen.generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private TestJwt() {
    }

    public static JwtDecoder decoder() {
        return JwtSupport.withValidators(NimbusJwtDecoder.withPublicKey((RSAPublicKey) KEYS.getPublic()).build(), ISSUER, AUDIENCE);
    }

    public static String token(String subject, UUID org, String... roles) {
        return build(subject, org == null ? null : org.toString(), AUDIENCE, ISSUER, roles);
    }

    public static String build(String subject, String org, String audience, String issuer, String... roles) {
        JWTClaimsSet.Builder claims = new JWTClaimsSet.Builder()
                .issuer(issuer).subject(subject).audience(List.of(audience, "account"))
                .issueTime(new Date()).expirationTime(Date.from(Instant.now().plusSeconds(600)))
                .claim("preferred_username", subject).claim("name", "Test " + subject)
                .claim("realm_access", Map.of("roles", List.of(roles)));
        if (org != null) {
            claims.claim("org_id", org);
        }
        try {
            SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("test").build(), claims.build());
            jwt.sign(new RSASSASigner(KEYS.getPrivate()));
            return jwt.serialize();
        } catch (JOSEException e) {
            throw new IllegalStateException(e);
        }
    }
}
