# BankFlow

BankFlow is a local-first microservices reference implementation of a banking
ledger built with **NestJS 12**, **Bun 1.4**, **Drizzle ORM**, **PostgreSQL 17**,
and **RabbitMQ 4.1**, orchestrated with **Docker Compose**.

It demonstrates account lookup, atomic double-entry transfers, transactional
outbox publishing, idempotent consumers with retries/DLQ, and a thin API
gateway. Every service owns its own database and runs on `127.0.0.1`.

## Architecture

```mermaid
flowchart LR
  Client[Client / curl / Swagger UI] -->|"HTTP :4000"| GW[API Gateway :4000]

  GW -->|"GET /accounts"| ACC[Account Service :4001]
  GW -->|"GET /balances"| LED[Ledger Service :4002]
  GW -->|"POST/GET /transfers"| TR[Transfer Service :4003]
  GW -->|"GET /notifications"| NS[Notification Service :4004]
  GW -->|"GET /audit-logs"| AS[Audit Service :4005]

  TR -->|"GET /accounts/:id"| ACC
  TR -->|"POST /postings, GET /transfers/:id"| LED

  ACC --> ADB[(account_db)]
  TR --> TDB[(transfer_db)]
  LED --> LDB[(ledger_db)]
  NS --> NDB[(notification_db)]
  AS --> AUDB[(audit_db)]

  LED -->|"outbox publish transfer.completed.v1"| RMQ[[RabbitMQ durable topic exchange bankflow.events]]
  RMQ -->|"notification.transfer.completed.v1"| NS
  RMQ -->|"audit.transfer.completed.v1"| AS
  RMQ -.->|"bounded retries exhausted"| NDLQ[[notification DLQ]]
  RMQ -.->|"bounded retries exhausted"| ADLQ[[audit DLQ]]
```

All services share one Compose bridge network (`bankflow-net`), one PostgreSQL
instance (with isolated databases/roles), and one RabbitMQ broker. Host ports
are bound to `127.0.0.1` for local development only.

| Service          | Port | Stack                              | Database          | Responsibility                                                  |
| ---------------- | ---- | ---------------------------------- | ----------------- | --------------------------------------------------------------- |
| API Gateway      | 4000 | NestJS, Bun                        | none              | HTTP proxy, validation, Swagger, correlation IDs, timeouts      |
| Account Service  | 4001 | NestJS, Bun, Drizzle               | `account_db`      | Account records; seeded with two accounts                        |
| Ledger Service   | 4002 | NestJS, Bun, Drizzle, amqplib      | `ledger_db`       | Double-entry postings, balances, row locking, outbox + publisher |
| Transfer Service | 4003 | NestJS, Bun, Drizzle               | `transfer_db`     | Transfer orchestration, states, idempotency, timeout recovery    |
| Notification     | 4004 | NestJS, Bun, Drizzle, amqplib      | `notification_db` | Consumes `transfer.completed.v1`; stores notifications           |
| Audit Service    | 4005 | NestJS, Bun, Drizzle, amqplib      | `audit_db`        | Consumes `transfer.completed.v1`; stores audit logs              |
| PostgreSQL       | 5432 | `postgres:17.5-alpine`             | all five DBs      | Persistent storage (`bankflow-postgres-data`)                    |
| RabbitMQ         | 5672 / 15672 | `rabbitmq:4.1.2-management-alpine` | —       | Event broker + management UI (`bankflow-rabbitmq-data`)          |

## Service communication

- **Synchronous, client-facing:** client → API Gateway → service over HTTP using
  Docker Compose service names (`http://account-service:4001`,
  `http://ledger-service:4002`, etc.).
- **Synchronous, service-to-service:**
  - Transfer Service validates accounts with `GET /accounts/:id` on Account
    Service.
  - Transfer Service executes transfers with `POST /postings` on Ledger Service
    and checks status with `GET /transfers/:transferId` during recovery.
  - Gateway forwards `x-correlation-id` to every upstream request (accepts a
    valid inbound value or generates a UUID; invalid values are replaced) and
    echoes it on the response.
- **Asynchronous, event-driven:**
  - Ledger Service writes `transfer.completed.v1` to its `outbox_events` table in
    the same transaction as the transfer.
  - The Ledger outbox publisher publishes confirmed, persistent, mandatory
    messages to the durable topic exchange `bankflow.events` with routing key
    `transfer.completed.v1`.
  - Notification Service consumes from `notification.transfer.completed.v1`;
    Audit Service consumes from `audit.transfer.completed.v1`. Each has its own
    durable DLQ: `<queue>.dlq`.
- **No direct database sharing:** services never query another service's
  database. References between databases (for example Account Service account
  IDs in Ledger Service) are logical IDs, not cross-database foreign keys.

## Database ownership

Each service connects with a dedicated role that can only log in to its own
database. `infrastructure/initdb/01-init-databases.sh` creates the five
databases, revokes `PUBLIC` access, assigns ownership, and locks down each
`public` schema.

| Database          | Role                | Service            | Tables / migrations                                                                 |
| ----------------- | ------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| `account_db`      | `account_user`      | Account Service    | `accounts`                                                                          |
| `ledger_db`       | `ledger_user`       | Ledger Service     | `ledger_accounts`, `transfers`, `postings`, `outbox_events`                         |
| `transfer_db`     | `transfer_user`     | Transfer Service   | `transfers`                                                                         |
| `notification_db` | `notification_user` | Notification       | `notifications`                                                                     |
| `audit_db`        | `audit_user`        | Audit Service      | `audit_logs`                                                                        |

Each service has its own Drizzle schema and SQL migrations under
`<service>/drizzle/`, applied by its container at startup via
`bun dist/database/migrate.js`. Account and Ledger containers also run
idempotent seed scripts:

- Account Service seeds two accounts:
  `11111111-1111-4111-8111-111111111111` (Alice Johnson) and
  `22222222-2222-4222-8222-222222222222` (Bob Smith).
- Ledger Service seeds those same account IDs with opening balances of
  `100000` and `50000` minor units (USD).

All monetary amounts are stored as integer minor units (cents) in PostgreSQL
`bigint` columns; APIs return them as JSON numbers.

## Important execution flows

### 1. Account / balance read

1. Client calls `GET /accounts` (or `/accounts/:id`, `/balances/:accountId`) on
   the gateway.
2. Gateway validates UUID parameters, applies `x-correlation-id`, and forwards
   the request to the owning service.
3. Account Service reads `account_db`; Ledger Service reads `ledger_db`.
4. Gateway returns the upstream status and JSON body unchanged, setting the
   request's correlation ID on the response header.

### 2. Transfer creation and recovery

1. Client sends `POST /transfers` to the gateway with an `Idempotency-Key`
   header and `{ fromAccountId, toAccountId, amount, currency? }`.
2. Gateway validates the body (UUIDs, positive integer amount, optional 3-letter
   currency, no unknown fields) and required header, then forwards to Transfer
   Service.
3. Transfer Service inserts a `PENDING` row in `transfer_db` using
   `ON CONFLICT (idempotency_key) DO NOTHING`.
   - Existing key with the same payload returns the existing transfer (and
     reconciles it if still `PENDING`).
   - Existing key with a different payload returns `409`.
4. Transfer Service validates both accounts via Account Service. Invalid or
   missing accounts mark the transfer `FAILED` with a `failureReason`.
5. Transfer Service calls Ledger Service `POST /postings`, using the Transfer
   Service row `id` as the Ledger `transferId` (shared idempotency key).
6. Ledger Service runs one PostgreSQL transaction:
   - locks both `ledger_accounts` rows with `SELECT ... FOR UPDATE` in sorted
     order (before any insert, avoiding FK key-share lock-upgrade deadlocks);
   - claims `transfers.transfer_id` (idempotent claim; duplicate returns the
     original transfer or `409` on payload mismatch);
   - checks currency and sufficient funds (`400` rolls back the transaction);
   - updates sender/recipient balances;
   - inserts two `postings` (debit sender, credit recipient);
   - inserts a `transfer.completed.v1` row in `outbox_events`.
7. Transfer Service marks the transfer `COMPLETED` on a 2xx ledger response, or
   `FAILED` with the ledger error message on a 4xx rejection. On timeout, 5xx,
   or network error it leaves the transfer `PENDING`.
8. **Timeout recovery:** a `GET /transfers/:id` or replay of the same
   `Idempotency-Key` reconciles a `PENDING` transfer by checking
   `GET {LEDGER_SERVICE_URL}/transfers/:transferId`: if completed, mark
   `COMPLETED`; if the ledger returns `404`, resubmit `POST /postings` with the
   same `transferId`; if still unreachable, stay `PENDING` for a later poll.

### 3. Outbox publishing

1. `OutboxPublisherService` polls `outbox_events` where `published_at IS NULL`
   every `OUTBOX_POLL_INTERVAL_MS` (default 5000 ms, batch of 50).
2. It connects to RabbitMQ with a **confirm channel**, asserts the durable topic
   exchange `bankflow.events`, and publishes each event with `persistent: true`,
   `mandatory: true`, `messageId` = outbox event ID, `type` / routing key =
   event type, and `correlationId` = transfer ID.
3. `published_at` is set only after the broker confirms the publish **and** no
   `basic.return` was received (the message was routable). Unroutable, nacked,
   or failed publishes remain unpublished and are retried on the next poll;
   connection failures are also retried.

### 4. Notification and Audit consumers

1. Each consumer declares its own durable queue and DLQ, binds the queue to
   `bankflow.events` with routing key `transfer.completed.v1`, sets
   `prefetch(1)`, and consumes with manual acknowledgements.
2. For a valid event (`eventId` from the `messageId` property and a valid
   payload), it inserts a row in its own database with `ON CONFLICT (event_id)
   DO NOTHING` and **ACKs only after the awaited database insert commits**.
3. Duplicate `eventId`s are acknowledged without inserting a second row.
4. On processing failure, the consumer republishes the message to the same
   queue with an incremented `x-retry-count` header through a confirm channel
   (bounded by `MAX_RETRIES`, default 3), then ACKs the original. After the
   final retry it publishes to its DLQ with `x-retry-count`, `x-last-error`, and
   `x-original-queue` headers, then ACKs the original. Consumers reconnect and
   resume consuming after a RabbitMQ restart.

## API endpoints

### Via API Gateway (`http://127.0.0.1:4000`)

Swagger UI: <http://127.0.0.1:4000/docs> · OpenAPI JSON: `/docs-json`

| Method | Path                         | Upstream             | Description                                    |
| ------ | ---------------------------- | -------------------- | ---------------------------------------------- |
| GET    | `/health`                    | gateway              | Gateway health check                           |
| GET    | `/accounts`                  | Account Service      | List accounts                                  |
| GET    | `/accounts/:id`              | Account Service      | Get account by UUID                            |
| GET    | `/balances/:accountId`       | Ledger Service       | Balance in integer minor units                 |
| POST   | `/transfers`                 | Transfer Service     | Create transfer (requires `Idempotency-Key`)   |
| GET    | `/transfers/:id`             | Transfer Service     | Transfer status (`PENDING`/`COMPLETED`/`FAILED`) |
| GET    | `/notifications`             | Notification Service | List processed transfer notifications          |
| GET    | `/notifications/:eventId`    | Notification Service | Get notification by event ID                   |
| GET    | `/audit-logs`                | Audit Service        | List processed audit logs                      |
| GET    | `/audit-logs/:eventId`       | Audit Service        | Get audit log by event ID                      |

Example:

```bash
curl -X POST http://127.0.0.1:4000/transfers \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-transfer-1" \
  -d '{
    "fromAccountId": "22222222-2222-4222-8222-222222222222",
    "toAccountId": "11111111-1111-4111-8111-111111111111",
    "amount": 125,
    "currency": "USD"
  }'
```

Gateway error handling: validation errors → `400`; upstream status/body are
passed through (for example `404`, `409`); upstream timeout →
`504` (default `UPSTREAM_TIMEOUT_MS=10000`); unreachable upstream → `502`.
Every response includes `x-correlation-id`.

### Direct service APIs (local development)

| Service        | Base URL              | Endpoints                                                                 | Swagger       |
| -------------- | --------------------- | ------------------------------------------------------------------------- | ------------- |
| Account        | `http://127.0.0.1:4001` | `GET /health`, `GET /accounts`, `GET /accounts/:id`                     | `/docs`       |
| Ledger         | `http://127.0.0.1:4002` | `GET /health`, `GET /balances/:accountId`, `POST /postings`, `GET /transfers/:transferId` | `/docs` |
| Transfer       | `http://127.0.0.1:4003` | `GET /health`, `POST /transfers`, `GET /transfers/:id`                  | `/docs`       |
| Notification   | `http://127.0.0.1:4004` | `GET /health`, `GET /notifications`, `GET /notifications/:eventId`      | `/docs`       |
| Audit          | `http://127.0.0.1:4005` | `GET /health`, `GET /audit-logs`, `GET /audit-logs/:eventId`            | `/docs`       |
| RabbitMQ UI    | `http://127.0.0.1:15672` | Management UI (login with `RABBITMQ_USER` / `RABBITMQ_PASSWORD`)        | —             |

`/postings` is a Ledger-internal endpoint used by Transfer Service and is not
proxied by the gateway.

## Setup and run

### Prerequisites

- Docker Desktop with Compose v2 (Apple Silicon supported; images are pinned to
  multi-arch versions `postgres:17.5-alpine` and
  `rabbitmq:4.1.2-management-alpine`).
- Bun 1.4.4 only if running services or tests outside Docker.

### Start the stack

```bash
cd infrastructure
cp .env.example .env      # first time only; edit local passwords if desired
docker compose up -d --build
docker compose ps
```

Startup order is enforced with health checks: PostgreSQL and RabbitMQ become
healthy first, then application services. The init script runs only when the
Postgres data volume is empty; services apply Drizzle migrations at container
startup, and Account/Ledger seed idempotently.

### Verify

```bash
curl http://127.0.0.1:4000/health
curl http://127.0.0.1:4000/accounts
curl http://127.0.0.1:4000/balances/11111111-1111-4111-8111-111111111111

docker compose -f infrastructure/compose.yaml ps

# PostgreSQL databases/roles and outbox state
docker compose -f infrastructure/compose.yaml exec postgres \
  psql -U ledger_user -d ledger_db -c "select event_type, published_at from outbox_events order by created_at desc limit 5;"

# RabbitMQ queues and bindings
docker compose -f infrastructure/compose.yaml exec rabbitmq \
  rabbitmqctl list_queues name durable messages_ready messages_unacknowledged
docker compose -f infrastructure/compose.yaml exec rabbitmq \
  rabbitmqctl list_bindings source_name destination_name routing_key
```

### Run tests

```bash
cd api-gateway
bun install
bun run test
```

### Local development (outside Docker)

Each service has its own `.env.example`; copy it to `.env` and set the local
database password/user values from `infrastructure/.env`. Then:

```bash
cd <service>
cp .env.example .env
bun install
bun run db:migrate    # services with migrations
bun run build && bun run start
# Account/Ledger also: bun run db:seed
```

### Stop and reset

```bash
cd infrastructure
docker compose stop          # stop containers, keep data
docker compose down          # remove containers/network, keep volumes
docker compose down -v       # remove containers, network, and data volumes
```

`docker compose down -v` makes the next start re-run initdb and reseed Account
and Ledger data.

## Test results

Verified on 2026-12-21 against the full Docker Compose stack.

### Automated Jest/Supertest suite (`api-gateway`)

`bun run test` — **1 suite passed, 6/6 tests passed**:

- `GET /health` returns ok and echoes correlation ID.
- Gateway forwards `x-correlation-id` and upstream JSON response.
- Invalid inbound correlation ID is replaced with a generated UUID.
- Upstream `404` status and body are passed through.
- `POST /transfers` rejects missing `Idempotency-Key` / invalid bodies and
  forwards a valid request with the key and JSON body.
- Slow upstream returns `504 Gateway Timeout`.

### Live end-to-end verification through the gateway

- Successful transfer (B→A 125): `201 COMPLETED`, balances changed correctly,
  notification and audit rows delivered.
- Insufficient funds: `201 FAILED` with `Insufficient funds`; balances
  unchanged and no event/notification produced.
- Duplicate `Idempotency-Key`: same payload returned the original transfer with
  no second debit; different payload returned `409`.
- 5 concurrent requests with the same key produced one transfer ID and one
  debit.
- 10 concurrent transfers all completed with no lost updates.
- Concurrent overspend race (10 × 1000 from a 6400 balance): exactly 6
  completed, 4 failed, balances remained non-negative and total was conserved
  at 150000 minor units.
- Notifications and audit logs received every completed transfer event exactly
  once with unique `eventId`s.
- RabbitMQ downtime: with the broker stopped, a transfer still completed in
  `transfer_db`/`ledger_db`; its outbox row stayed `published_at IS NULL`, and
  notification/audit counts did not change. After `docker compose start
  rabbitmq`, the outbox publisher reconnected, delivered and marked the event
  published, and both consumers reconnected and processed it. Durable queues
  and bindings were retained.
- Event deduplication: republishing the recovered event twice directly to
  `bankflow.events` produced duplicate-ignore logs in both consumers and no
  additional rows (21 unique `event_id`s in each table).

Note: live verification leaves test rows in the local Docker volumes (at the
end of the run: balances `650` / `149350`, 21 notifications, 21 audit logs, 58
outbox events — all published). Use `docker compose down -v` followed by
`docker compose up -d --build` for clean seeded data.

## Engineering trade-offs and limitations

- **Single PostgreSQL instance, isolated databases:** simple local setup and
  clear role/database isolation, but not physical database-per-service or
  independent scaling. Cross-service references (account IDs) are logical and
  not enforced by foreign keys.
- **Synchronous orchestration:** Transfer Service coordinates Account and Ledger
  over HTTP without a distributed transaction. Ledger is atomic, and Transfer
  Service uses `transferId` idempotency plus lazy recovery; a transfer can remain
  `PENDING` until a replay or status poll triggers reconciliation (no background
  reconciler).
- **Transactional outbox with polling:** guarantees an event is stored with the
  transfer and survives broker downtime; at-least-once delivery is handled by
  consumer `event_id` deduplication. Trade-offs are a polling delay (5s default),
  single-publisher batch scan, no cleanup/archival of sent outbox rows, and
  at-least-once semantics on consumer crash after DB commit but before ACK.
- **Fixed immediate consumer retries + DLQ:** bounded retries are simple and
  observable, but there is no exponential backoff, no automatic DLQ replay, and
  a poison message waits in the DLQ for manual inspection.
- **Minimal gateway:** no authentication/authorization, rate limiting, retries,
  circuit breaker, aggregation, or schema translation; it validates and proxies
  HTTP. Request validation is duplicated between gateway and services.
- **Correlation IDs:** propagated as an HTTP header (`x-correlation-id`) and
  returned to callers; services do not yet emit structured logs/metrics/traces
  keyed by it. The event envelope uses `transferId` as `correlationId`.
- **Amounts:** `bigint` minor units avoid floating-point errors; JSON responses
  use JavaScript numbers (`bigint` mode `number`), so values are bounded by
  `Number.MAX_SAFE_INTEGER`.
- **Local-dev security:** credentials are placeholders in `.env.example`; host
  ports bind only to `127.0.0.1`; there is no TLS, secrets manager, Kubernetes
  manifests, or cloud deployment.
- **Test coverage:** automated tests are minimal Jest/Supertest gateway tests;
  service behavior was validated with live end-to-end and failure-injection
  checks through Compose rather than a full automated cross-service test suite.

## Repository layout

```
.
├── README.md
├── account-service/        # NestJS + Drizzle, port 4001
├── api-gateway/            # NestJS HTTP gateway + Jest/Supertest tests, port 4000
├── audit-service/          # RabbitMQ consumer + GET /audit-logs, port 4005
├── infrastructure/
│   ├── compose.yaml        # PostgreSQL, RabbitMQ and all six Node/Bun services
│   ├── initdb/             # Database/role provisioning
│   ├── .env.example
│   └── README.md
├── ledger-service/         # Double-entry ledger + outbox publisher, port 4002
├── notification-service/   # RabbitMQ consumer + GET /notifications, port 4004
└── transfer-service/       # Transfer orchestration, port 4003
```

Each service directory contains its own `README.md`, `Dockerfile`,
`.env.example`, Drizzle migrations, and source files.
