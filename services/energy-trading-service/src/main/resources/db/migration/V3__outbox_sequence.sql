-- Outbox relay ordering must not depend on wall-clock timestamps: a monotonic sequence assigned at insert time
-- gives a total order of events in commit-insert order.
ALTER TABLE outbox_events ADD COLUMN seq BIGSERIAL NOT NULL;
DROP INDEX IF EXISTS ix_outbox_pending;
CREATE INDEX ix_outbox_pending ON outbox_events (seq) WHERE published_at IS NULL;
