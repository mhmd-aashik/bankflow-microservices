# Transfer Service

BankFlow Transfer Service built with NestJS, Bun, Drizzle ORM and `transfer_db`.
Runs on port `4003`. Orchestrates transfers between Account Service and Ledger
Service.

## Endpoints

| Method | Path             | Description                         |
| ------ | ---------------- | ----------------------------------- |
| POST   | `/transfers`     | Create a transfer (idempotent)      |
| GET    | `/transfers/:id` | Transfer status (recovers PENDING)  |
| GET    | `/health`        | Service and database health check   |
| GET    | `/docs`          | Swagger UI                          |

### POST /transfers

Requires header `Idempotency-Key` (max 128 chars).

```json
{
  "fromAccountId": "22222222-2222-4222-8222-222222222222",
  "toAccountId": "11111111-1111-4111-8111-111111111111",
  "amount": 1000,
  "currency": "USD"
}
```

Flow:

1. Insert a `PENDING` transfer keyed by the unique `Idempotency-Key` (payload
   mismatch on replay returns `409`; matching replay returns the existing row).
2. Validate both accounts with `GET {ACCOUNT_SERVICE_URL}/accounts/:id`.
3. Execute via `POST {LEDGER_SERVICE_URL}/postings` using the transfer's `id`
   as the ledger `transferId` (ledger-side idempotency key).
4. Transition to `COMPLETED` on success, `FAILED` with `failureReason` on
   validation/ledger rejection, or stay `PENDING` on timeout/5xx/network error.

### Recovery

`GET /transfers/:id` (and a replay of the same `Idempotency-Key`) reconciles a
`PENDING` transfer by querying `GET {LEDGER_SERVICE_URL}/transfers/:id`:

- ledger reports `completed` → mark `COMPLETED`;
- ledger returns `404` → resubmit `POST /postings` with the same `transferId`;
- ledger still unreachable → remain `PENDING` for the next poll.

## Local development

```bash
cd transfer-service
cp .env.example .env
bun install
bun run build && bun run start
```

Or via Compose from `infrastructure/`:

```bash
docker compose up -d --build transfer-service
```
