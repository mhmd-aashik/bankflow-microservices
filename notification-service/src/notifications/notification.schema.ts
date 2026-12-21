import { bigint, jsonb, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export interface TransferCompletedPayload {
  transferId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  currency: string;
}

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: varchar("event_id", { length: 128 }).notNull().unique(),
  transferId: uuid("transfer_id").notNull(),
  fromAccountId: uuid("from_account_id").notNull(),
  toAccountId: uuid("to_account_id").notNull(),
  amount: bigint("amount", { mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  payload: jsonb("payload").$type<TransferCompletedPayload>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Notification = typeof notifications.$inferSelect;
