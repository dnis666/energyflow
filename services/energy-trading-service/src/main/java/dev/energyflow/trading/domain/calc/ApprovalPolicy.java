package dev.energyflow.trading.domain.calc;

import java.math.BigDecimal;
import java.util.Objects;
import java.util.Set;

/**
 * Four-eyes approval rule.
 * <ul>
 *   <li>The user who created (or, for event-born contracts, owns) the contract can never approve it.</li>
 *   <li>Total value &gt; threshold: only EXECUTIVE or ADMIN may approve.</li>
 *   <li>Otherwise ENERGY_TRADER, EXECUTIVE or ADMIN may approve.</li>
 * </ul>
 */
public record ApprovalPolicy(BigDecimal executiveThresholdBrl) {

    public enum Decision { ALLOWED, SAME_USER, INSUFFICIENT_ROLE }

    public ApprovalPolicy {
        Objects.requireNonNull(executiveThresholdBrl);
    }

    public boolean requiresExecutive(BigDecimal totalValueBrl) {
        return totalValueBrl.compareTo(executiveThresholdBrl) > 0;
    }

    public Decision evaluate(String createdBy, String approver, Set<String> approverRoles, BigDecimal totalValueBrl) {
        if (createdBy != null && createdBy.equals(approver)) {
            return Decision.SAME_USER;
        }
        boolean executive = approverRoles.contains("EXECUTIVE") || approverRoles.contains("ADMIN");
        if (requiresExecutive(totalValueBrl)) {
            return executive ? Decision.ALLOWED : Decision.INSUFFICIENT_ROLE;
        }
        return executive || approverRoles.contains("ENERGY_TRADER") ? Decision.ALLOWED : Decision.INSUFFICIENT_ROLE;
    }
}
