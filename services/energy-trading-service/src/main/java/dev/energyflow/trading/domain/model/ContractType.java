package dev.energyflow.trading.domain.model;

public enum ContractType {
    SALE, PURCHASE;

    public String codePrefix() {
        return this == SALE ? "CV" : "CC";
    }
}
