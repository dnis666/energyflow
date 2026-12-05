package dev.energyflow.trading.shared.error;

import org.springframework.http.HttpStatus;

public class BusinessRuleException extends ApiException {

    public BusinessRuleException(String message) {
        super(HttpStatus.UNPROCESSABLE_CONTENT, "business-rule-violation", message);
    }

    public BusinessRuleException(String type, String message) {
        super(HttpStatus.UNPROCESSABLE_CONTENT, type, message);
    }
}
