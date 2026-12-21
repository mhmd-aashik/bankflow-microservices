# API Gateway

Minimal NestJS + Bun HTTP gateway on port `4000`. No database, no business
logic — it validates requests and proxies to microservices by Docker service
name.

## Routes

| Gateway endpoint              | Upstream service     | Upstream path                |
| ----------------------------- | -------------------- | ---------------------------- |
| GET `/accounts`               | account-service      | `/accounts`                  |
| GET `/accounts/:id`           | account-service      | `/accounts/:id`              |
| GET `/balances/:accountId`    | ledger-service       | `/balances/:accountId`       |
| POST `/transfers`             | transfer-service     | `/transfers`                 |
| GET `/transfers/:id`          | transfer-service     | `/transfers/:id`             |
| GET `/notifications`          | notification-service | `/notifications`             |
| GET `/notifications/:eventId` | notification-service | `/notifications/:eventId`    |
| GET `/audit-logs`             | audit-service        | `/audit-logs`                |
| GET `/audit-logs/:eventId`    | audit-service        | `/audit-logs/:eventId`       |
| GET `/health`                 | gateway              | —                            |
| GET `/docs`                   | Swagger UI           | —                            |

`POST /transfers` requires the `Idempotency-Key` header and validates the body
(`fromAccountId`, `toAccountId`, integer `amount`, optional 3-letter
`currency`). UUID params are validated too.

## Behavior

- **Correlation IDs**: accepts `x-correlation-id` (validated) or generates a
  UUID, echoes it on the response, and forwards it to the upstream service.
- **Validation**: global `ValidationPipe` (whitelist, forbid unknown fields)
  and DTO validation for `POST /transfers`.
- **Timeouts**: every upstream request uses `AbortSignal.timeout` with
  `UPSTREAM_TIMEOUT_MS` (default 10000 ms); timeout → `504`, network error →
  `502`.
- **Error handling**: upstream status codes and JSON error bodies are passed
  through unchanged.

## Environment

`PORT`, `ACCOUNT_SERVICE_URL`, `LEDGER_SERVICE_URL`, `TRANSFER_SERVICE_URL`,
`NOTIFICATION_SERVICE_URL`, `AUDIT_SERVICE_URL`, `UPSTREAM_TIMEOUT_MS` (see
`.env.example`).

Run via Compose from `infrastructure/`:

```bash
docker compose up -d --build api-gateway
```
