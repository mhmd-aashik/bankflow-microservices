import { Controller, Get, NotFoundException, Param } from "@nestjs/common";
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { eq } from "drizzle-orm";

import { DatabaseService } from "../database/database.service";
import { Notification, notifications } from "./notification.schema";

@ApiTags("notifications")
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: "List processed transfer notifications" })
  @ApiOkResponse({ description: "Notifications" })
  findAll(): Promise<Notification[]> {
    return this.database.db
      .select()
      .from(notifications)
      .orderBy(notifications.createdAt);
  }

  @Get(":eventId")
  @ApiOperation({ summary: "Get a notification by eventId" })
  @ApiOkResponse({ description: "Notification" })
  @ApiNotFoundResponse({ description: "Notification not found" })
  async findOne(@Param("eventId") eventId: string): Promise<Notification> {
    const [notification] = await this.database.db
      .select()
      .from(notifications)
      .where(eq(notifications.eventId, eventId))
      .limit(1);

    if (!notification) {
      throw new NotFoundException(`Notification ${eventId} not found`);
    }
    return notification;
  }
}
