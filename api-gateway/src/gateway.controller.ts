import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";

import { CreateTransferDto } from "./create-transfer.dto";
import { ProxyResult, ProxyService, Upstream } from "./proxy.service";

@ApiTags("gateway")
@Controller()
export class GatewayController {
  constructor(private readonly proxy: ProxyService) {}

  @Get("health")
  @ApiOperation({ summary: "Gateway health check" })
  @ApiOkResponse({ description: "Gateway is running" })
  health(): { status: string; service: string; timestamp: string } {
    return {
      status: "ok",
      service: "api-gateway",
      timestamp: new Date().toISOString(),
    };
  }

  @Get("accounts")
  @ApiTags("accounts")
  @ApiOperation({ summary: "List accounts (Account Service)" })
  listAccounts(
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo("account", "GET", "/accounts", res, correlationId);
  }

  @Get("accounts/:id")
  @ApiTags("accounts")
  @ApiOperation({ summary: "Get account by ID (Account Service)" })
  @ApiParam({ name: "id", format: "uuid" })
  getAccount(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "account",
      "GET",
      `/accounts/${id}`,
      res,
      correlationId,
    );
  }

  @Get("balances/:accountId")
  @ApiTags("balances")
  @ApiOperation({
    summary: "Get account balance in minor units (Ledger Service)",
  })
  @ApiParam({ name: "accountId", format: "uuid" })
  getBalance(
    @Param("accountId", new ParseUUIDPipe()) accountId: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "ledger",
      "GET",
      `/balances/${accountId}`,
      res,
      correlationId,
    );
  }

  @Post("transfers")
  @ApiTags("transfers")
  @ApiOperation({ summary: "Create a transfer (Transfer Service)" })
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description: "Unique key per transfer request",
  })
  @ApiCreatedResponse({
    description: "Transfer created (PENDING, COMPLETED or FAILED)",
  })
  @ApiBadRequestResponse({
    description: "Invalid body or missing Idempotency-Key",
  })
  async createTransfer(
    @Body() dto: CreateTransferDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-correlation-id") correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    const key = idempotencyKey?.trim();
    if (!key || key.length > 128) {
      throw new BadRequestException(
        "Idempotency-Key header is required (max 128 characters)",
      );
    }
    return this.proxyTo("transfer", "POST", "/transfers", res, correlationId, {
      idempotencyKey: key,
      body: dto,
    });
  }

  @Get("transfers/:id")
  @ApiTags("transfers")
  @ApiOperation({ summary: "Get transfer status (Transfer Service)" })
  @ApiParam({ name: "id", format: "uuid" })
  getTransfer(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "transfer",
      "GET",
      `/transfers/${id}`,
      res,
      correlationId,
    );
  }

  @Get("notifications")
  @ApiTags("notifications")
  @ApiOperation({
    summary: "List processed notifications (Notification Service)",
  })
  listNotifications(
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "notification",
      "GET",
      "/notifications",
      res,
      correlationId,
    );
  }

  @Get("notifications/:eventId")
  @ApiTags("notifications")
  @ApiOperation({
    summary: "Get notification by eventId (Notification Service)",
  })
  @ApiParam({ name: "eventId", format: "uuid" })
  getNotification(
    @Param("eventId", new ParseUUIDPipe()) eventId: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "notification",
      "GET",
      `/notifications/${eventId}`,
      res,
      correlationId,
    );
  }

  @Get("audit-logs")
  @ApiTags("audit")
  @ApiOperation({ summary: "List processed audit logs (Audit Service)" })
  listAuditLogs(
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo("audit", "GET", "/audit-logs", res, correlationId);
  }

  @Get("audit-logs/:eventId")
  @ApiTags("audit")
  @ApiOperation({ summary: "Get audit log by eventId (Audit Service)" })
  @ApiParam({ name: "eventId", format: "uuid" })
  getAuditLog(
    @Param("eventId", new ParseUUIDPipe()) eventId: string,
    @Res({ passthrough: true }) res: Response,
    @Headers("x-correlation-id") correlationId?: string,
  ): Promise<unknown> {
    return this.proxyTo(
      "audit",
      "GET",
      `/audit-logs/${eventId}`,
      res,
      correlationId,
    );
  }

  private async proxyTo(
    upstream: Upstream,
    method: "GET" | "POST",
    path: string,
    res: Response,
    correlationId?: string,
    extra: { idempotencyKey?: string; body?: unknown } = {},
  ): Promise<unknown> {
    const result: ProxyResult = await this.proxy.forward(
      upstream,
      method,
      path,
      {
        correlationId,
        ...extra,
      },
    );
    res.status(result.status);
    return result.body;
  }
}
