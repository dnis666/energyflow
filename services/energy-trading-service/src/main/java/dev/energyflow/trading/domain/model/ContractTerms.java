package dev.energyflow.trading.domain.model;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.time.LocalDate;

/** Negotiable economic terms. Supply always starts on the first day of a month. */
public record ContractTerms(BigDecimal monthlyVolumeMwh, BigDecimal priceBrlMwh, BigDecimal flexibilityPct,
                            LocalDate startDate, int termMonths) {

    public ContractTerms {
        monthlyVolumeMwh = Decimals.mwh(monthlyVolumeMwh);
        priceBrlMwh = Decimals.brl(priceBrlMwh);
        flexibilityPct = Decimals.pct(flexibilityPct);
    }

    public LocalDate endDate() {
        return startDate.plusMonths(termMonths).minusDays(1);
    }

    /** Total contract value = monthly volume x price x term months (BRL, scale 2). */
    public BigDecimal totalValueBrl() {
        return Decimals.brl(monthlyVolumeMwh.multiply(priceBrlMwh).multiply(BigDecimal.valueOf(termMonths)));
    }
}
