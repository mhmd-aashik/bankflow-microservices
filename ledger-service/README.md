# Ledger Service

BankFlow Ledger Service built with NestJS, Bun, Drizzle ORM and `ledger_db`.
Runs on port `4002`. Amounts are integer minor units (cents).

## Endpoints

| Method | Path                     | Description                                   |
| ------ | ------------------------ | --------------------------------------------- |
| GET    | `/health`                | Service and database health check             |
| GET    | `/balances/:accountId`   | Account balance in minor units                |
| POST   | `/postings`              | Atomic double-entry transfer (debit + credit) |
| GET    | `/transfers/:transferId` | Transfer status with its two postings         |
| GET    | `/docs`                  | Swagger UI                                    |

### POST /postings

```json
{
  "transferId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "fromAccountId": "11111111-1111-4111-8111-111111111111",
  "toAccountId": "22222222-2222-4222-8222-222222222222",
  "amount": 2500,
  "currency": "USD"
}
```

In one PostgreSQL transaction the service:

1. Locks both account rows with `SELECT ... FOR UPDATE` in sorted order,
   before inserting anything, so concurrent transfers cannot deadlock on
   foreign-key locks or lose updates.
2. Claims `transferId` as the idempotency key (primary key on `transfers`).
   Repeating the same request returns the original transfer; reusing the key
   with a different payload returns `409`.
3. Rejects insufficient funds (rolls back everything) and updates balances.
4. Writes two postings (debit sender, credit recipient).
5. Writes a `transfer.completed.v1` event to `outbox_events`.

All steps commit or roll back together, including the outbox event.

## Outbox publisher

A background publisher polls unsent `outbox_events` (`published_at IS NULL`)
every `OUTBOX_POLL_INTERVAL_MS` and publishes each event to RabbitMQ:

- Durable topic exchange `RABBITMQ_EXCHANGE` (default `bankflow.events`),
  asserted on connect.
- Routing key and `type` = `transfer.completed.v1`.
- Persistent messages (`deliveryMode 2`), `mandatory: true`, publisher
  confirms via a confirm channel.
- An event is marked sent (`published_at`) only after the broker confirms the
  publish **and** the message was routable (no basic.return).
- Unroutable / nacked / failed publishes leave `published_at` NULL and are
  retried on the next poll; broker connection errors are retried as well.

Environment: `RABBITMQ_URL`, `RABBITMQ_EXCHANGE`, `OUTBOX_POLL_INTERVAL_MS`.
Consumers bind their own queue to the exchange with routing key
`transfer.completed.v1`.

## Seed data

Ledger accounts are seeded with the Account Service seeded account IDs:

| Account ID                             | Balance (minor units) |
| -------------------------------------- | --------------------- |
| `11111111-1111-4111-8111-111111111111` | `100000`              |
| `22222222-2222-4222-8222-222222222222` | `50000`               |

## Local development

```bash
cd ledger-service
cp .env.example .env   # first time only; set DATABASE_URL to your local password
bun install
bun run db:migrate
bun run db:seed
bun run build && bun run start
```

Or via Compose from `infrastructure/`:

```bash
docker compose up -d --build ledger-service
```
