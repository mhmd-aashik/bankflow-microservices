import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { DatabaseModule } from "./database/database.module";
import { TransferEventsConsumer } from "./events/transfer-events.consumer";
import { HealthController } from "./health/health.controller";
import { NotificationsController } from "./notifications/notifications.controller";

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DatabaseModule],
  controllers: [HealthController, NotificationsController],
  providers: [TransferEventsConsumer],
})
export class AppModule {}
