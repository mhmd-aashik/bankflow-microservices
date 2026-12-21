import { Module } from "@nestjs/common";

import { DatabaseModule } from "../database/database.module";
import { LedgerController } from "./ledger.controller";
import { LedgerService } from "./ledger.service";

@Module({
  imports: [DatabaseModule],
  controllers: [LedgerController],
  providers: [LedgerService],
})
export class LedgerModule {}
