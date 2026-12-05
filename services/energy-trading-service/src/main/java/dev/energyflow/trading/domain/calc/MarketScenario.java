package dev.energyflow.trading.domain.calc;

import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.Decimals;
import java.math.BigDecimal;
import java.util.List;

/**
 * Price/volume stress test on the submarket positions.
 *
 * <pre>
 * shocked PLD  = PLD  x (1 + pldShock%)
 * shocked sold = sold x (1 + volumeShock%)        (purchases are firm contracts and do not move)
 * exposure     = (purchased - sold) x PLD
 * impact       = shocked exposure - base exposure
 * </pre>
 */
public final class MarketScenario {

    private MarketScenario() {
    }

    public static Result simulate(List<Position> positions, BigDecimal pldShockPct, BigDecimal volumeShockPct) {
        BigDecimal pldFactor = BigDecimal.ONE.add(Decimals.fraction(pldShockPct));
        BigDecimal volFactor = BigDecimal.ONE.add(Decimals.fraction(volumeShockPct));
        if (pldFactor.signum() < 0 || volFactor.signum() < 0) {
            throw new IllegalArgumentException("Shocks below -100% are not meaningful");
        }
        BigDecimal baseTotal = BigDecimal.ZERO;
        BigDecimal shockedTotal = BigDecimal.ZERO;
        List<Line> lines = new java.util.ArrayList<>();
        for (Position p : positions) {
            BigDecimal base = Profitability.exposure(p.purchasedMwh(), p.soldMwh(), p.pldBrlMwh());
            BigDecimal shockedPld = Decimals.brl(p.pldBrlMwh().multiply(pldFactor));
            BigDecimal shockedSold = Decimals.mwh(p.soldMwh().multiply(volFactor));
            BigDecimal shocked = Profitability.exposure(p.purchasedMwh(), shockedSold, shockedPld);
            lines.add(new Line(p.submarket(), Decimals.mwh(p.purchasedMwh()), Decimals.mwh(p.soldMwh()), shockedSold,
                    Decimals.brl(p.pldBrlMwh()), shockedPld, base, shocked, Decimals.brl(shocked.subtract(base))));
            baseTotal = baseTotal.add(base);
            shockedTotal = shockedTotal.add(shocked);
        }
        return new Result(lines, Decimals.brl(baseTotal), Decimals.brl(shockedTotal),
                Decimals.brl(shockedTotal.subtract(baseTotal)));
    }

    public record Position(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal pldBrlMwh) {
    }

    public record Line(Submarket submarket, BigDecimal purchasedMwh, BigDecimal soldMwh, BigDecimal shockedSoldMwh,
                       BigDecimal pldBrlMwh, BigDecimal shockedPldBrlMwh, BigDecimal baseExposureBrl,
                       BigDecimal shockedExposureBrl, BigDecimal impactBrl) {
    }

    public record Result(List<Line> submarkets, BigDecimal baseExposureBrl, BigDecimal shockedExposureBrl,
                         BigDecimal impactBrl) {
    }
}
