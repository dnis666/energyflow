package dev.energyflow.trading.config;

import java.math.BigDecimal;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "energyflow.rules")
public record RulesProperties(
        String zone,
        String referenceDate,
        Approval approval,
        ContractDefaults contractDefaults,
        Flexibility flexibility,
        Renewal renewal,
        int expiringWindowDays,
        Overconsumption overconsumption,
        Anomaly anomaly,
        Dashboard dashboard) {

    public record Approval(BigDecimal executiveThresholdBrl) {
    }

    public record ContractDefaults(BigDecimal flexibilityPct, int billingDay, int paymentTermDays, String priceIndex,
                                   String energySource) {
    }

    public record Flexibility(BigDecimal minPct, BigDecimal maxPct) {
    }

    public record Renewal(int defaultTermMonths) {
    }

    public record Overconsumption(int lookbackMonths, int minMonths) {
    }

    public record Anomaly(BigDecimal zScoreThreshold, int minHistoryMonths) {
    }

    public record Dashboard(int topN, int maxRangeMonths) {
    }
}
