package dev.energyflow.trading.domain.model;

import java.util.EnumSet;
import java.util.Set;

public enum ContractStatus {
    DRAFT, PENDING_APPROVAL, APPROVED, ACTIVE, EXPIRED, TERMINATED;

    public Set<ContractStatus> allowedTargets() {
        return switch (this) {
            case DRAFT -> EnumSet.of(PENDING_APPROVAL);
            case PENDING_APPROVAL -> EnumSet.of(DRAFT, APPROVED, ACTIVE);
            case APPROVED -> EnumSet.of(ACTIVE, TERMINATED);
            case ACTIVE -> EnumSet.of(EXPIRED, TERMINATED);
            case EXPIRED, TERMINATED -> EnumSet.noneOf(ContractStatus.class);
        };
    }

    public boolean canTransitionTo(ContractStatus target) {
        return allowedTargets().contains(target);
    }

    public boolean isNegotiation() {
        return this == DRAFT || this == PENDING_APPROVAL;
    }

    /** Statuses in which energy is (or was) delivered. */
    public boolean hasDelivered() {
        return this == ACTIVE || this == EXPIRED || this == TERMINATED;
    }
}
