FROM oven/bun:1.4.4-slim AS build
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY drizzle ./drizzle
RUN bun run build

FROM oven/bun:1.4.4-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle

USER bun
EXPOSE 4001

# Apply migrations and seed idempotently, then start the service.
CMD ["sh", "-c", "bun dist/database/migrate.js && bun dist/database/seed.js && exec bun dist/main.js"]
