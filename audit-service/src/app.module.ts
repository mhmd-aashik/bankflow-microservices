import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { AuditLogsController } from "./audit/audit-logs.controller";
import { DatabaseModule } from "./database/database.module";
import { TransferEventsConsumer } from "./events/transfer-events.consumer";
import { HealthController } from "./health/health.controller";

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
  controllers: [HealthController, AuditLogsController],
  providers: [TransferEventsConsumer],
})
export class AppModule {}
