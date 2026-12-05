package dev.energyflow.trading.application;

import dev.energyflow.trading.domain.model.ContractType;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public final class ContractCommands {

    private ContractCommands() {
    }

    public record Create(
            @NotNull ContractType type,
            UUID customerId,
            UUID supplierId,
            @Size(max = 30) String energySource,
            @NotNull @DecimalMin(value = "0.001") @Digits(integer = 11, fraction = 3) BigDecimal monthlyVolumeMwh,
            @NotNull @DecimalMin(value = "0.01") @Digits(integer = 10, fraction = 2) BigDecimal priceBrlMwh,
            @DecimalMin("0.00") @Digits(integer = 3, fraction = 2) BigDecimal flexibilityPct,
            @NotNull LocalDate startDate,
            @NotNull @Min(1) @Max(240) Integer termMonths,
            @Min(1) @Max(28) Integer billingDay,
            @Min(0) @Max(120) Integer paymentTermDays) {
    }

    public record Terms(
            @NotNull @DecimalMin(value = "0.001") @Digits(integer = 11, fraction = 3) BigDecimal monthlyVolumeMwh,
            @NotNull @DecimalMin(value = "0.01") @Digits(integer = 10, fraction = 2) BigDecimal priceBrlMwh,
            @NotNull @DecimalMin("0.00") @Digits(integer = 3, fraction = 2) BigDecimal flexibilityPct,
            LocalDate startDate,
            @Min(1) @Max(240) Integer termMonths,
            @Size(max = 500) String reason) {
    }

    public record Reason(@NotBlank @Size(max = 500) String reason) {
    }

    public record Renew(
            @Min(1) @Max(240) Integer termMonths,
            @DecimalMin(value = "0.01") @Digits(integer = 10, fraction = 2) BigDecimal priceBrlMwh,
            @DecimalMin(value = "0.001") @Digits(integer = 11, fraction = 3) BigDecimal monthlyVolumeMwh) {
    }
}
