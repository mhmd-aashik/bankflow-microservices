# Notification Service

Minimal NestJS + Bun + Drizzle consumer for `transfer.completed.v1` events
(port `4004`, database `notification_db`).

## Behavior

- Durable queue `notification.transfer.completed.v1`, bound to durable topic
  exchange `bankflow.events` with routing key `transfer.completed.v1`.
- Deduplicates by `eventId` (`messageId` property) via unique `event_id`
  column; duplicates are acknowledged without inserting.
- Commits the notification row before ACKing the message.
- Failed processing is retried up to `MAX_RETRIES` (default 3) using an
  `x-retry-count` header, then moved to durable DLQ
  `notification.transfer.completed.v1.dlq`.

## Endpoints

| Method | Path                         | Description                     |
| ------ | ---------------------------- | ------------------------------- |
| GET    | `/notifications`             | List processed notifications    |
| GET    | `/notifications/:eventId`    | Get notification by eventId     |
| GET    | `/health`                    | Service and DB health check     |
| GET    | `/docs`                      | Swagger UI                      |

## Environment

`PORT`, `DATABASE_URL`, `RABBITMQ_URL`, `RABBITMQ_EXCHANGE`,
`RABBITMQ_QUEUE`, `RABBITMQ_DLQ`, `MAX_RETRIES` (see `.env.example`).

Run via Compose from `infrastructure/`:

```bash
docker compose up -d --build notification-service
```
