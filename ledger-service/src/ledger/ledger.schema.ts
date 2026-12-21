import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const postingDirectionEnum = pgEnum("posting_direction", [
  "debit",
  "credit",
]);

export const transferStatusEnum = pgEnum("transfer_status", ["completed"]);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    accountId: uuid("account_id").primaryKey(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    // Integer minor units (e.g. cents), never fractional.
    balance: bigint("balance", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("ledger_accounts_balance_non_negative", sql`${table.balance} >= 0`),
  ],
);

export const transfers = pgTable(
  "transfers",
  {
    // Client-supplied idempotency key.
    transferId: uuid("transfer_id").primaryKey(),
    fromAccountId: uuid("from_account_id")
      .notNull()
      .references(() => ledgerAccounts.accountId),
    toAccountId: uuid("to_account_id")
      .notNull()
      .references(() => ledgerAccounts.accountId),
    amount: bigint("amount", { mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    status: transferStatusEnum("status").notNull().default("completed"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("transfers_amount_positive", sql`${table.amount} > 0`),
    check(
      "transfers_distinct_accounts",
      sql`${table.fromAccountId} <> ${table.toAccountId}`,
    ),
  ],
);

export const postings = pgTable(
  "postings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => transfers.transferId),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.accountId),
    direction: postingDirectionEnum("direction").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [check("postings_amount_positive", sql`${table.amount} > 0`)],
);

export const outboxEvents = pgTable("outbox_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  transferId: uuid("transfer_id")
    .notNull()
    .references(() => transfers.transferId),
  eventType: varchar("event_type", { length: 100 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
});

export type LedgerAccount = typeof ledgerAccounts.$inferSelect;
export type Transfer = typeof transfers.$inferSelect;
export type Posting = typeof postings.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
