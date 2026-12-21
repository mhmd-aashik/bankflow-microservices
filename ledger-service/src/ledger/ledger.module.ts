import { Module } from "@nestjs/common";

import { DatabaseModule } from "../database/database.module";
import { OutboxPublisherService } from "../outbox/outbox-publisher.service";
import { LedgerController } from "./ledger.controller";
import { LedgerService } from "./ledger.service";

@Module({
  imports: [DatabaseModule],
  controllers: [LedgerController],
  providers: [LedgerService, OutboxPublisherService],
})
export class LedgerModule {}
