# Audit Service

Minimal NestJS + Bun + Drizzle consumer for `transfer.completed.v1` events
(port `4005`, database `audit_db`).

## Behavior

- Durable queue `audit.transfer.completed.v1`, bound to durable topic exchange
  `bankflow.events` with routing key `transfer.completed.v1`.
- Deduplicates by `eventId` (`messageId` property) via unique `event_id`
  column; duplicates are acknowledged without inserting.
- Commits the audit row before ACKing the message.
- Failed processing is retried up to `MAX_RETRIES` (default 3) using an
  `x-retry-count` header, then moved to durable DLQ
  `audit.transfer.completed.v1.dlq`.

## Endpoints

| Method | Path                    | Description                   |
| ------ | ----------------------- | ----------------------------- |
| GET    | `/audit-logs`           | List processed audit logs     |
| GET    | `/audit-logs/:eventId`  | Get audit log by eventId      |
| GET    | `/health`               | Service and DB health check   |
| GET    | `/docs`                 | Swagger UI                    |

## Environment

`PORT`, `DATABASE_URL`, `RABBITMQ_URL`, `RABBITMQ_EXCHANGE`,
`RABBITMQ_QUEUE`, `RABBITMQ_DLQ`, `MAX_RETRIES` (see `.env.example`).

Run via Compose from `infrastructure/`:

```bash
docker compose up -d --build audit-service
```
