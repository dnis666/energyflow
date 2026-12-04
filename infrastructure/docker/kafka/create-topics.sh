#!/usr/bin/env bash
set -euo pipefail
BS=${BOOTSTRAP:-kafka:9092}
for t in commercial.opportunity.won.v1 energy.contract.activated.v1 energy.contract.terminated.v1 energy.consumption.measured.v1 financial.invoice.issued.v1 financial.payment.confirmed.v1 financial.payment.failed.v1 financial.invoice.overdue.v1; do
  /opt/kafka/bin/kafka-topics.sh --bootstrap-server "$BS" --create --if-not-exists --topic "$t" --partitions 6 --replication-factor 1 --config retention.ms=1209600000
  /opt/kafka/bin/kafka-topics.sh --bootstrap-server "$BS" --create --if-not-exists --topic "$t.dlq" --partitions 1 --replication-factor 1 --config retention.ms=2592000000
done
/opt/kafka/bin/kafka-topics.sh --bootstrap-server "$BS" --list
