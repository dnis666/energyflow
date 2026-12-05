package dev.energyflow.trading.adapter.messaging;

/** Malformed or contract-violating message: never retried, sent straight to the DLQ. */
public class InvalidEventException extends RuntimeException {

    public InvalidEventException(String message) {
        super(message);
    }

    public InvalidEventException(String message, Throwable cause) {
        super(message, cause);
    }
}
