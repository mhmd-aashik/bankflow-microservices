import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { ledgerAccounts } from "../ledger/ledger.schema";
import * as schema from "./schema";

// Account IDs match the two accounts seeded by the Account Service.
// Balances are stored in integer minor units (cents).
const seedAccounts = [
  {
    accountId: "11111111-1111-4111-8111-111111111111",
    currency: "USD",
    balance: 100000,
  },
  {
    accountId: "22222222-2222-4222-8222-222222222222",
    currency: "USD",
    balance: 50000,
  },
];

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to seed the database.");
  }

  const pool = new Pool({ connectionString });
  try {
    const db = drizzle(pool, { schema });
    await db.insert(ledgerAccounts).values(seedAccounts).onConflictDoNothing();
    console.log(`Seeded ${seedAccounts.length} ledger accounts (idempotent).`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
