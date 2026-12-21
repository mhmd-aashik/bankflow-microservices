# BankFlow Infrastructure (Phase 02)

Local development infrastructure for BankFlow: PostgreSQL 17 and RabbitMQ 4
with the management UI. Pinned multi-arch images work on Apple Silicon and
x86_64. Ports are bound to `127.0.0.1` only.

## Layout

```
infrastructure/
├── compose.yaml                 # Postgres + RabbitMQ services, volumes, network
├── .env.example                 # Committed template of required variables
├── .env                         # Local values (git-ignored)
├── initdb/
│   └── 01-init-databases.sh     # Creates databases and isolated roles on first run
└── README.md
```

## Databases and permissions

| Database          | Role                | Password variable          |
| ----------------- | ------------------- | -------------------------- |
| `account_db`      | `account_user`      | `ACCOUNT_DB_PASSWORD`      |
| `transfer_db`     | `transfer_user`     | `TRANSFER_DB_PASSWORD`     |
| `ledger_db`       | `ledger_user`       | `LEDGER_DB_PASSWORD`       |
| `notification_db` | `notification_user` | `NOTIFICATION_DB_PASSWORD` |
| `audit_db`        | `audit_user`        | `AUDIT_DB_PASSWORD`        |

Each service role owns its database and `public` schema. `PUBLIC` privileges
are revoked on every database, so each role can connect only to its own
database. `POSTGRES_USER` is the bootstrap superuser and should only be used
for administration.

> Init scripts run **only when the Postgres data volume is empty**. After
> changing `initdb/`, reset the volume with `docker compose down -v` and start
> again (this deletes local data).

## Configuration

Compose reads `infrastructure/.env` automatically for `${VAR}` substitution
and passes the same values into the Postgres init script. Required variables
have no fallback, so Compose fails fast if one is missing.

## Start

```bash
cd infrastructure
cp .env.example .env      # first time only; then edit passwords
docker compose up -d
docker compose ps
```

## Verify

Health checks should report `healthy` for both services:

```bash
docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
```

Postgres — list databases and confirm isolated login:

```bash
docker compose exec postgres psql -U bankflow_admin -d postgres -c '\l'
docker compose exec postgres psql -U account_user -d account_db -c 'select current_user, current_database();'
# Expected to fail (no CONNECT privilege):
docker compose exec postgres psql -U account_user -d ledger_db -c 'select 1;'
```

RabbitMQ:

```bash
docker compose exec rabbitmq rabbitmq-diagnostics -q check_running
curl -s -u "$RABBITMQ_USER:$RABBITMQ_PASSWORD" http://127.0.0.1:15672/api/overview | head -c 200
```

Endpoints:

- PostgreSQL: `127.0.0.1:5432`
- RabbitMQ AMQP: `127.0.0.1:5672`
- RabbitMQ management UI: <http://127.0.0.1:15672> (login with `RABBITMQ_USER` / `RABBITMQ_PASSWORD`)
- Account Service (when built with `docker compose up -d --build`): `127.0.0.1:4001` — Swagger at <http://127.0.0.1:4001/docs>, health at <http://127.0.0.1:4001/health>
- Ledger Service: `127.0.0.1:4002` — Swagger at <http://127.0.0.1:4002/docs>, health at <http://127.0.0.1:4002/health>
- Transfer Service: `127.0.0.1:4003` — Swagger at <http://127.0.0.1:4003/docs>, health at <http://127.0.0.1:4003/health>
- Notification Service: `127.0.0.1:4004` — Swagger at <http://127.0.0.1:4004/docs>, health at <http://127.0.0.1:4004/health>
- Audit Service: `127.0.0.1:4005` — Swagger at <http://127.0.0.1:4005/docs>, health at <http://127.0.0.1:4005/health>
- API Gateway: `127.0.0.1:4000` — Swagger at <http://127.0.0.1:4000/docs>, health at <http://127.0.0.1:4000/health>

## Stop

```bash
cd infrastructure
docker compose stop          # stop containers, keep data
docker compose down          # remove containers and network, keep volumes
docker compose down -v       # remove containers, network and data volumes
```
