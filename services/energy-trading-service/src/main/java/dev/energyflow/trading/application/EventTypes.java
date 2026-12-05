package dev.energyflow.trading.application;

public final class EventTypes {

    public static final String PRODUCER = "energy-trading-service";
    public static final String CONTRACT_ACTIVATED = "energy.contract.activated";
    public static final String CONTRACT_TERMINATED = "energy.contract.terminated";
    public static final String CONSUMPTION_MEASURED = "energy.consumption.measured";
    public static final String OPPORTUNITY_WON_TOPIC = "commercial.opportunity.won.v1";

    private EventTypes() {
    }

    public static String topic(String eventType, int major) {
        return eventType + ".v" + major;
    }
}
