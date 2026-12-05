package dev.energyflow.trading.shared.security;

import java.util.Set;
import java.util.UUID;

/** Authenticated caller. {@code orgId} always comes from the token, never from the request. */
public record CurrentUser(String subject, String username, String name, UUID orgId, Set<String> roles) {

    public boolean hasRole(String role) {
        return roles.contains(role);
    }

    public boolean hasAnyRole(String... candidates) {
        for (String r : candidates) {
            if (roles.contains(r)) {
                return true;
            }
        }
        return false;
    }
}
