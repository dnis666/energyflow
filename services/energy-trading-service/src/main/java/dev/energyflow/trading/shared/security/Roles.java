package dev.energyflow.trading.shared.security;

public final class Roles {

    public static final String ADMIN = "ADMIN";
    public static final String EXECUTIVE = "EXECUTIVE";
    public static final String FINANCIAL_ANALYST = "FINANCIAL_ANALYST";
    public static final String ENERGY_TRADER = "ENERGY_TRADER";
    public static final String SALES_MANAGER = "SALES_MANAGER";
    public static final String AUDITOR = "AUDITOR";

    public static final String[] READERS = {ADMIN, EXECUTIVE, FINANCIAL_ANALYST, ENERGY_TRADER, SALES_MANAGER, AUDITOR};
    public static final String[] WRITERS = {ADMIN, ENERGY_TRADER};
    public static final String[] APPROVERS = {ADMIN, EXECUTIVE, ENERGY_TRADER};

    private Roles() {
    }
}
