package dev.energyflow.trading.shared.error;

import org.springframework.http.HttpStatus;

public class ForbiddenOperationException extends ApiException {

    public ForbiddenOperationException(String message) {
        super(HttpStatus.FORBIDDEN, "forbidden-operation", message);
    }

    public ForbiddenOperationException(String type, String message) {
        super(HttpStatus.FORBIDDEN, type, message);
    }
}
