package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.util.Collection;

/**
 * Revenue, cost and margin formulas. Intermediate products keep full precision; results are rounded HALF_EVEN
 * to money scale (2) or percentage scale (2).
 */
public final class Profitability {

    private Profitability() {
    }

    /** Revenue of one month of a sale contract = billable MWh x price. */
    public static BigDecimal revenue(BigDecimal billableMwh, BigDecimal priceBrlMwh) {
        return Decimals.brl(billableMwh.multiply(priceBrlMwh));
    }

    /**
     * Weighted average purchase price (WAPP) of a submarket/month =
     * SUM(volume_i x price_i) / SUM(volume_i) over purchase contracts in force. Null when nothing was purchased.
     */
    public static BigDecimal weightedAveragePrice(Collection<VolumePrice> purchases) {
        BigDecimal volume = BigDecimal.ZERO;
        BigDecimal amount = BigDecimal.ZERO;
        for (VolumePrice p : purchases) {
            volume = volume.add(p.volumeMwh());
            amount = amount.add(p.volumeMwh().multiply(p.priceBrlMwh()));
        }
        return volume.signum() == 0 ? null : amount.divide(volume, Decimals.MONEY_SCALE + 4, Decimals.ROUNDING);
    }

    /**
     * Energy acquisition cost of a sale = billable MWh x unit cost, where unit cost is the submarket/month WAPP or,
     * when the portfolio bought nothing there, the PLD (energy would be bought on the spot market).
     */
    public static BigDecimal acquisitionCost(BigDecimal billableMwh, BigDecimal wapp, BigDecimal pld) {
        BigDecimal unitCost = wapp != null ? wapp : pld;
        if (unitCost == null) {
            throw new IllegalArgumentException("Neither WAPP nor PLD available");
        }
        return Decimals.brl(billableMwh.multiply(unitCost));
    }

    /** Gross margin = revenue - acquisition cost. */
    public static BigDecimal grossMargin(BigDecimal revenue, BigDecimal cost) {
        return Decimals.brl(revenue.subtract(cost));
    }

    /** Margin % = margin / revenue x 100 (null when revenue is zero). */
    public static BigDecimal marginPct(BigDecimal margin, BigDecimal revenue) {
        return Decimals.percentOf(margin, revenue);
    }

    /**
     * Estimated settlement cost of energy outside the flexibility band = (consumed - billable) x PLD.
     * Positive: energy delivered above the band, to be settled (bought) at PLD. Negative: unused energy below the
     * band, settled (sold) at PLD.
     */
    public static BigDecimal settlementCost(BigDecimal outsideBandMwh, BigDecimal pld) {
        return Decimals.brl(outsideBandMwh.multiply(pld));
    }

    /**
     * Financial exposure of a submarket = (purchased - sold) x PLD. Positive = long (surplus valued at PLD),
     * negative = short (deficit that must be covered at PLD).
     */
    public static BigDecimal exposure(BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal pld) {
        return Decimals.brl(purchasedMwh.subtract(soldMwh).multiply(pld));
    }

    /**
     * Portfolio profitability = sales revenue - purchase cost + spot settlement of the net position.
     * Result % = result / revenue x 100.
     */
    public static PortfolioResult portfolio(BigDecimal salesRevenue, BigDecimal purchaseCost, BigDecimal spotSettlement) {
        BigDecimal result = Decimals.brl(salesRevenue.subtract(purchaseCost).add(spotSettlement));
        return new PortfolioResult(Decimals.brl(salesRevenue), Decimals.brl(purchaseCost), Decimals.brl(spotSettlement),
                result, Decimals.percentOf(result, salesRevenue));
    }

    public record VolumePrice(BigDecimal volumeMwh, BigDecimal priceBrlMwh) {
    }

    public record PortfolioResult(BigDecimal salesRevenueBrl, BigDecimal purchaseCostBrl, BigDecimal spotSettlementBrl,
                                  BigDecimal resultBrl, BigDecimal resultPct) {
    }
}
