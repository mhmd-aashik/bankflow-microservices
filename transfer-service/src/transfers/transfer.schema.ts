import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const transferStatusEnum = pgEnum("transfer_status", [
  "pending",
  "completed",
  "failed",
]);

export const transfers = pgTable(
  "transfers",
  {
    // Also used as the ledger transferId for idempotent execution/recovery.
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: varchar("idempotency_key", { length: 128 })
      .notNull()
      .unique(),
    fromAccountId: uuid("from_account_id").notNull(),
    toAccountId: uuid("to_account_id").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    status: transferStatusEnum("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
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

export type Transfer = typeof transfers.$inferSelect;
export type TransferStatus = Transfer["status"];
