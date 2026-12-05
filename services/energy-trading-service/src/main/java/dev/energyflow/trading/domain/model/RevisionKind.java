package dev.energyflow.trading.domain.model;

public enum RevisionKind {
    /** Terms at creation. */
    ORIGINAL,
    /** Negotiation change before approval (DRAFT / PENDING_APPROVAL). */
    PROPOSAL,
    /** Change to an approved or active contract. */
    AMENDMENT,
    /** Annual IPCA price adjustment. */
    PRICE_ADJUSTMENT
}
