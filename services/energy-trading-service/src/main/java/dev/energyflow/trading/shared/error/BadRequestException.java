package dev.energyflow.trading.shared.error;

import org.springframework.http.HttpStatus;

public class BadRequestException extends ApiException {

    public BadRequestException(String message) {
        super(HttpStatus.BAD_REQUEST, "bad-request", message);
    }

    public BadRequestException(String type, String message) {
        super(HttpStatus.BAD_REQUEST, type, message);
    }
}
