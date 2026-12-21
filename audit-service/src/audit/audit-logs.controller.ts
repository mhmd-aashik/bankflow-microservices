import { Controller, Get, NotFoundException, Param } from "@nestjs/common";
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { eq } from "drizzle-orm";

import { DatabaseService } from "../database/database.service";
import { AuditLog, auditLogs } from "./audit.schema";

@ApiTags("audit-logs")
@Controller("audit-logs")
export class AuditLogsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: "List processed transfer audit logs" })
  @ApiOkResponse({ description: "Audit logs" })
  findAll(): Promise<AuditLog[]> {
    return this.database.db
      .select()
      .from(auditLogs)
      .orderBy(auditLogs.createdAt);
  }

  @Get(":eventId")
  @ApiOperation({ summary: "Get an audit log by eventId" })
  @ApiOkResponse({ description: "Audit log" })
  @ApiNotFoundResponse({ description: "Audit log not found" })
  async findOne(@Param("eventId") eventId: string): Promise<AuditLog> {
    const [auditLog] = await this.database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.eventId, eventId))
      .limit(1);

    if (!auditLog) {
      throw new NotFoundException(`Audit log ${eventId} not found`);
    }
    return auditLog;
  }
}
