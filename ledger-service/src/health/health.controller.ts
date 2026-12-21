import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";

import { DatabaseService } from "../database/database.service";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: "Service and database health check" })
  @ApiOkResponse({
    schema: {
      type: "object",
      properties: {
        status: { type: "string", example: "ok" },
        database: { type: "string", example: "up" },
        timestamp: { type: "string", format: "date-time" },
      },
    },
  })
  async check(): Promise<{
    status: string;
    database: string;
    timestamp: string;
  }> {
    await this.database.ping();
    return {
      status: "ok",
      database: "up",
      timestamp: new Date().toISOString(),
    };
  }
}
