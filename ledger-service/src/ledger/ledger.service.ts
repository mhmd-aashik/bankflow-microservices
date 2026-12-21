import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { eq, inArray, sql } from "drizzle-orm";

import { DatabaseService } from "../database/database.service";
import {
  ledgerAccounts,
  outboxEvents,
  postings,
  transfers,
  LedgerAccount,
  Posting,
  Transfer,
} from "./ledger.schema";

export interface TransferStatus extends Transfer {
  postings: Posting[];
}

@Injectable()
export class LedgerService {
  constructor(private readonly database: DatabaseService) {}

  async getBalance(accountId: string): Promise<LedgerAccount> {
    const [account] = await this.database.db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.accountId, accountId))
      .limit(1);

    if (!account) {
      throw new NotFoundException(`Ledger account ${accountId} not found`);
    }

    return account;
  }

  async createPosting(input: {
    transferId: string;
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    currency?: string;
  }): Promise<Transfer> {
    const currency = input.currency ?? "USD";

    if (input.fromAccountId === input.toAccountId) {
      throw new BadRequestException(
        "fromAccountId and toAccountId must differ",
      );
    }

    return this.database.db.transaction(async (tx) => {
      // Lock both account rows first, in deterministic order. Locking before
      // inserting the transfer avoids deadlocks caused by foreign-key
      // KEY SHARE locks being upgraded to FOR UPDATE concurrently.
      const locked = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          inArray(ledgerAccounts.accountId, [
            input.fromAccountId,
            input.toAccountId,
          ]),
        )
        .orderBy(ledgerAccounts.accountId)
        .for("update");

      if (locked.length !== 2) {
        throw new NotFoundException("Ledger account not found");
      }

      const fromAccount = locked.find(
        (row) => row.accountId === input.fromAccountId,
      );
      const toAccount = locked.find(
        (row) => row.accountId === input.toAccountId,
      );

      if (!fromAccount || !toAccount) {
        throw new NotFoundException("Ledger account not found");
      }

      // Claim the idempotency key. A duplicate returns the original transfer
      // without touching balances.
      const [inserted] = await tx
        .insert(transfers)
        .values({
          transferId: input.transferId,
          fromAccountId: input.fromAccountId,
          toAccountId: input.toAccountId,
          amount: input.amount,
          currency,
          status: "completed",
        })
        .onConflictDoNothing()
        .returning();

      if (!inserted) {
        const [existing] = await tx
          .select()
          .from(transfers)
          .where(eq(transfers.transferId, input.transferId))
          .limit(1);

        if (!existing) {
          throw new ConflictException("Transfer could not be created");
        }

        const sameRequest =
          existing.fromAccountId === input.fromAccountId &&
          existing.toAccountId === input.toAccountId &&
          existing.amount === input.amount &&
          existing.currency === currency;

        if (!sameRequest) {
          throw new ConflictException(
            "transferId already used with a different payload",
          );
        }

        return existing;
      }

      if (
        fromAccount.currency !== currency ||
        toAccount.currency !== currency
      ) {
        throw new BadRequestException("Currency mismatch");
      }

      if (fromAccount.balance < input.amount) {
        throw new BadRequestException("Insufficient funds");
      }

      await tx
        .update(ledgerAccounts)
        .set({
          balance: sql`${ledgerAccounts.balance} - ${input.amount}`,
          updatedAt: new Date(),
        })
        .where(eq(ledgerAccounts.accountId, input.fromAccountId));

      await tx
        .update(ledgerAccounts)
        .set({
          balance: sql`${ledgerAccounts.balance} + ${input.amount}`,
          updatedAt: new Date(),
        })
        .where(eq(ledgerAccounts.accountId, input.toAccountId));

      // Double-entry: one debit and one equal credit per transfer.
      await tx.insert(postings).values([
        {
          transferId: input.transferId,
          accountId: input.fromAccountId,
          direction: "debit",
          amount: input.amount,
        },
        {
          transferId: input.transferId,
          accountId: input.toAccountId,
          direction: "credit",
          amount: input.amount,
        },
      ]);

      // Transactional outbox: written in the same transaction as the transfer.
      await tx.insert(outboxEvents).values({
        transferId: input.transferId,
        eventType: "transfer.completed.v1",
        payload: {
          transferId: input.transferId,
          fromAccountId: input.fromAccountId,
          toAccountId: input.toAccountId,
          amount: input.amount,
          currency,
        },
      });

      return inserted;
    });
  }

  async getTransfer(transferId: string): Promise<TransferStatus> {
    const [transfer] = await this.database.db
      .select()
      .from(transfers)
      .where(eq(transfers.transferId, transferId))
      .limit(1);

    if (!transfer) {
      throw new NotFoundException(`Transfer ${transferId} not found`);
    }

    const transferPostings = await this.database.db
      .select()
      .from(postings)
      .where(eq(postings.transferId, transferId))
      .orderBy(postings.direction);

    return { ...transfer, postings: transferPostings };
  }
}
