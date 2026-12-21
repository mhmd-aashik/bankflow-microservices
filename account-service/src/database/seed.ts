import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { accounts } from "../accounts/account.schema";
import * as schema from "./schema";

const seedAccounts = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    accountNumber: "BF-0000000001",
    holderName: "Alice Johnson",
    email: "alice.johnson@example.com",
    currency: "USD",
    status: "active" as const,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    accountNumber: "BF-0000000002",
    holderName: "Bob Smith",
    email: "bob.smith@example.com",
    currency: "USD",
    status: "active" as const,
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
    await db.insert(accounts).values(seedAccounts).onConflictDoNothing();
    console.log(`Seeded ${seedAccounts.length} accounts (idempotent).`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
