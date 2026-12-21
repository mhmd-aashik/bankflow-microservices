import { Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { accounts, Account } from "./account.schema";
import { DatabaseService } from "../database/database.service";

@Injectable()
export class AccountsService {
  constructor(private readonly database: DatabaseService) {}

  async findAll(): Promise<Account[]> {
    return this.database.db.select().from(accounts).orderBy(accounts.createdAt);
  }

  async findOne(id: string): Promise<Account> {
    const [account] = await this.database.db
      .select()
      .from(accounts)
      .where(eq(accounts.id, id))
      .limit(1);

    if (!account) {
      throw new NotFoundException(`Account ${id} not found`);
    }

    return account;
  }
}
