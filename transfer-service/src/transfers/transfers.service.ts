import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { and, eq } from "drizzle-orm";

import { DatabaseService } from "../database/database.service";
import { Transfer, transfers } from "./transfer.schema";

interface CreateTransferInput {
  idempotencyKey: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  currency?: string;
}

@Injectable()
export class TransfersService {
  private readonly accountServiceUrl: string;
  private readonly ledgerServiceUrl: string;
  private readonly ledgerTimeoutMs: number;

  constructor(
    private readonly database: DatabaseService,
    config: ConfigService,
  ) {
    this.accountServiceUrl = config.get<string>(
      "ACCOUNT_SERVICE_URL",
      "http://127.0.0.1:4001",
    );
    this.ledgerServiceUrl = config.get<string>(
      "LEDGER_SERVICE_URL",
      "http://127.0.0.1:4002",
    );
    this.ledgerTimeoutMs = Number(
      config.get<string>("LEDGER_TIMEOUT_MS", "5000"),
    );
  }

  async create(input: CreateTransferInput): Promise<Transfer> {
    const idempotencyKey = input.idempotencyKey?.trim();
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw new BadRequestException(
        "Idempotency-Key header is required (max 128 characters)",
      );
    }

    const currency = input.currency ?? "USD";

    if (input.fromAccountId === input.toAccountId) {
      throw new BadRequestException(
        "fromAccountId and toAccountId must differ",
      );
    }

    // Persist PENDING before any external call. The unique idempotency key
    // guarantees a single transfer row across duplicate/concurrent requests.
    const [created] = await this.database.db
      .insert(transfers)
      .values({
        idempotencyKey,
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId,
        amount: input.amount,
        currency,
        status: "pending",
      })
      .onConflictDoNothing({ target: transfers.idempotencyKey })
      .returning();

    if (!created) {
      const existing = await this.findByIdempotencyKey(idempotencyKey);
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
          "Idempotency-Key already used with a different payload",
        );
      }

      if (existing.status === "pending") {
        return this.reconcile(existing);
      }
      return existing;
    }

    return this.execute(created);
  }

  async findOne(id: string): Promise<Transfer> {
    const transfer = await this.findById(id);
    if (!transfer) {
      throw new NotFoundException(`Transfer ${id} not found`);
    }

    // Polling a pending transfer triggers recovery/reconciliation.
    if (transfer.status === "pending") {
      return this.reconcile(transfer);
    }
    return transfer;
  }

  private async execute(transfer: Transfer): Promise<Transfer> {
    const accountError = await this.validateAccounts(transfer);
    if (accountError) {
      return this.markFailed(transfer.id, accountError);
    }

    return this.submitToLedger(transfer);
  }

  // Recovery for PENDING transfers: same transferId is reused as the ledger
  // idempotency key, so replaying the request or checking ledger status is safe.
  private async reconcile(transfer: Transfer): Promise<Transfer> {
    try {
      const response = await this.ledgerRequest(
        `/transfers/${transfer.id}`,
        { method: "GET" },
        this.ledgerTimeoutMs,
      );

      if (response.ok) {
        const ledgerTransfer = (await response.json()) as { status?: string };
        if (ledgerTransfer.status === "completed") {
          return this.markCompleted(transfer.id);
        }
        return transfer;
      }

      if (response.status === 404) {
        // Ledger never processed this transferId; submit it again.
        const accountError = await this.validateAccounts(transfer);
        if (accountError) {
          return this.markFailed(transfer.id, accountError);
        }
        return this.submitToLedger(transfer);
      }

      return transfer;
    } catch {
      // Ledger still unreachable/timed out; keep PENDING for a later retry.
      return transfer;
    }
  }

  private async submitToLedger(transfer: Transfer): Promise<Transfer> {
    try {
      const response = await this.ledgerRequest(
        "/postings",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            transferId: transfer.id,
            fromAccountId: transfer.fromAccountId,
            toAccountId: transfer.toAccountId,
            amount: transfer.amount,
            currency: transfer.currency,
          }),
        },
        this.ledgerTimeoutMs,
      );

      if (response.ok) {
        return this.markCompleted(transfer.id);
      }

      if (response.status >= 400 && response.status < 500) {
        const body = (await response.json().catch(() => null)) as {
          message?: string | string[];
        } | null;
        const message = Array.isArray(body?.message)
          ? body.message.join("; ")
          : (body?.message ?? `Ledger rejected transfer (${response.status})`);
        return this.markFailed(transfer.id, message);
      }

      // 5xx: outcome uncertain, stay PENDING for recovery.
      return (await this.findById(transfer.id)) ?? transfer;
    } catch {
      // Timeout/network error: outcome unknown. Keep PENDING; recovery will
      // query the ledger by transferId on the next poll or retry.
      return (await this.findById(transfer.id)) ?? transfer;
    }
  }

  private async validateAccounts(transfer: Transfer): Promise<string | null> {
    const checks = await Promise.all(
      [transfer.fromAccountId, transfer.toAccountId].map(async (accountId) => {
        try {
          const response = await this.accountRequest(`/accounts/${accountId}`);
          if (response.status === 404) {
            return `Account ${accountId} not found`;
          }
          if (!response.ok) {
            return `Account Service returned ${response.status}`;
          }
          const account = (await response.json()) as { currency?: string };
          if (account.currency && account.currency !== transfer.currency) {
            return `Currency mismatch for account ${accountId}`;
          }
          return null;
        } catch {
          return "Account Service unavailable";
        }
      }),
    );

    return checks.find((error) => error !== null) ?? null;
  }

  private async accountRequest(path: string): Promise<Response> {
    return fetch(`${this.accountServiceUrl}${path}`, {
      signal: AbortSignal.timeout(this.ledgerTimeoutMs),
    });
  }

  private async ledgerRequest(
    path: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> {
    return fetch(`${this.ledgerServiceUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  private async markCompleted(id: string): Promise<Transfer> {
    const [updated] = await this.database.db
      .update(transfers)
      .set({ status: "completed", failureReason: null, updatedAt: new Date() })
      .where(and(eq(transfers.id, id), eq(transfers.status, "pending")))
      .returning();

    return updated ?? (await this.findById(id))!;
  }

  private async markFailed(id: string, reason: string): Promise<Transfer> {
    const [updated] = await this.database.db
      .update(transfers)
      .set({ status: "failed", failureReason: reason, updatedAt: new Date() })
      .where(and(eq(transfers.id, id), eq(transfers.status, "pending")))
      .returning();

    return updated ?? (await this.findById(id))!;
  }

  private async findById(id: string): Promise<Transfer | undefined> {
    const [transfer] = await this.database.db
      .select()
      .from(transfers)
      .where(eq(transfers.id, id))
      .limit(1);
    return transfer;
  }

  private async findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<Transfer | undefined> {
    const [transfer] = await this.database.db
      .select()
      .from(transfers)
      .where(eq(transfers.idempotencyKey, idempotencyKey))
      .limit(1);
    return transfer;
  }
}
