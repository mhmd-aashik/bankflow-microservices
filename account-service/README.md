# Account Service

BankFlow Account Service built with NestJS, Bun, Drizzle ORM and `account_db`.
Runs on port `4001`.

## Endpoints

| Method | Path            | Description                              |
| ------ | --------------- | ---------------------------------------- |
| GET    | `/health`       | Service and database health check        |
| GET    | `/accounts`     | List all accounts                        |
| GET    | `/accounts/:id` | Get an account by UUID                   |
| GET    | `/docs`         | Swagger UI (`/docs-json` for OpenAPI)    |

## Local development

Requires the Phase 02 infrastructure (`infrastructure/compose.yaml`) running.

```bash
cd account-service
cp .env.example .env   # first time only; set DATABASE_URL to your local password
bun install
bun run db:migrate     # apply migrations from drizzle/
bun run db:seed        # insert two seeded accounts (idempotent)
bun run build
bun run start
```

Or run the full stack with Docker Compose from `infrastructure/`:

```bash
cd infrastructure
docker compose up -d --build account-service
```

The container applies migrations and seeds automatically before starting.

## Local scripts

| Script              | Purpose                                        |
| ------------------- | ---------------------------------------------- |
| `bun run build`     | Compile TypeScript to `dist/`                  |
| `bun run start`     | Run compiled service with Bun                  |
| `bun run start:dev` | Rebuild and watch `dist/` with Bun             |
| `bun run db:generate` | Generate a Drizzle migration from the schema |
| `bun run db:migrate`  | Apply migrations to `account_db`              |
| `bun run db:seed`     | Seed two accounts idempotently                |
