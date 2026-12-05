package dev.energyflow.trading.domain.calc;

import static org.assertj.core.api.Assertions.assertThat;

import dev.energyflow.trading.domain.calc.ApprovalPolicy.Decision;
import java.math.BigDecimal;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ApprovalPolicyTest {

    private final ApprovalPolicy policy = new ApprovalPolicy(new BigDecimal("5000000.00"));
    private final BigDecimal small = new BigDecimal("4999999.99");
    private final BigDecimal threshold = new BigDecimal("5000000.00");
    private final BigDecimal large = new BigDecimal("5000000.01");

    @Test
    void creatorCanNeverApproveEvenAsAdmin() {
        assertThat(policy.evaluate("u1", "u1", Set.of("ADMIN"), small)).isEqualTo(Decision.SAME_USER);
    }

    @Test
    void traderApprovesUpToTheThresholdInclusive() {
        assertThat(policy.evaluate("u1", "u2", Set.of("ENERGY_TRADER"), small)).isEqualTo(Decision.ALLOWED);
        assertThat(policy.evaluate("u1", "u2", Set.of("ENERGY_TRADER"), threshold)).isEqualTo(Decision.ALLOWED);
    }

    @Test
    void aboveThresholdNeedsExecutiveOrAdmin() {
        assertThat(policy.evaluate("u1", "u2", Set.of("ENERGY_TRADER"), large)).isEqualTo(Decision.INSUFFICIENT_ROLE);
        assertThat(policy.evaluate("u1", "u2", Set.of("EXECUTIVE"), large)).isEqualTo(Decision.ALLOWED);
        assertThat(policy.evaluate("u1", "u2", Set.of("ADMIN"), large)).isEqualTo(Decision.ALLOWED);
        assertThat(policy.requiresExecutive(large)).isTrue();
        assertThat(policy.requiresExecutive(threshold)).isFalse();
    }

    @Test
    void readOnlyRolesCannotApprove() {
        assertThat(policy.evaluate("u1", "u2", Set.of("AUDITOR", "FINANCIAL_ANALYST"), small))
                .isEqualTo(Decision.INSUFFICIENT_ROLE);
    }
}
