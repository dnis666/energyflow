# Runbook — Kafka consumer failure / lag

**Signals:** `KafkaConsumerLagHigh`, `DeadLetterTopicReceivingMessages`, consumer health DOWN.

1. Identify the group and topic (Grafana → EnergyFlow → Kafka consumer lag).
2. Check service logs for the consumer (`correlationId`, `eventId`). Transient errors (DB timeout) are retried with exponential backoff automatically.
3. If messages are in `<topic>.dlq`: inspect with `docker compose exec kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic <topic>.dlq --from-beginning --property print.headers=true`.
4. Fix the cause (schema bug, missing projection), deploy, then re-publish DLQ messages to the main topic. Consumers are idempotent (`processed_events`), so re-publishing already-applied events is safe.
5. If a consumer is stuck on a poison message without DLQ routing, reset offsets only after confirming idempotency: `kafka-consumer-groups.sh --reset-offsets --to-offset <n> --execute`.
