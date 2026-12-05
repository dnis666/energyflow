package dev.energyflow.trading.shared.error;

import org.springframework.http.HttpStatus;

public class ConflictException extends ApiException {

    public ConflictException(String message) {
        super(HttpStatus.CONFLICT, "conflict", message);
    }

    public ConflictException(String type, String message) {
        super(HttpStatus.CONFLICT, type, message);
    }
}
