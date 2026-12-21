-- Rename legacy outbox event type to the versioned routing key.
UPDATE "outbox_events"
SET "event_type" = 'transfer.completed.v1'
WHERE "event_type" = 'transfer.completed';
