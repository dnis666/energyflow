package dev.energyflow.trading.shared;

import dev.energyflow.trading.shared.error.BadRequestException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;

/** A billing month ("YYYY-MM"), persisted as the first day of the month. */
public final class Competence {

    private Competence() {
    }

    public static YearMonth parse(String value, String field) {
        try {
            return YearMonth.parse(value);
        } catch (DateTimeParseException | NullPointerException e) {
            throw new BadRequestException("Invalid " + field + ": expected YYYY-MM");
        }
    }

    public static LocalDate firstDay(YearMonth ym) {
        return ym.atDay(1);
    }

    public static YearMonth of(LocalDate date) {
        return YearMonth.from(date);
    }

    public static String format(LocalDate date) {
        return YearMonth.from(date).toString();
    }
}
