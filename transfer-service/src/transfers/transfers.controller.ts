import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

import { CreateTransferDto } from "./transfer.dto";
import { Transfer } from "./transfer.schema";
import { TransfersService } from "./transfers.service";

@ApiTags("transfers")
@Controller("transfers")
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Post()
  @ApiOperation({
    summary: "Create a transfer (idempotent via Idempotency-Key header)",
    description:
      "Validates accounts via Account Service and executes the transfer via Ledger Service. " +
      "Returns PENDING when the ledger outcome is unknown; the same transferId is used for recovery.",
  })
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description: "Unique key per transfer request",
  })
  @ApiCreatedResponse({
    description: "Transfer created (PENDING, COMPLETED or FAILED)",
  })
  @ApiConflictResponse({
    description: "Idempotency-Key reused with a different payload",
  })
  create(
    @Headers("idempotency-key") idempotencyKey: string,
    @Body() dto: CreateTransferDto,
  ): Promise<Transfer> {
    return this.transfersService.create({ idempotencyKey, ...dto });
  }

  @Get(":id")
  @ApiOperation({
    summary: "Get transfer status",
    description:
      "Reconciles PENDING transfers with the Ledger Service by transferId.",
  })
  @ApiOkResponse({ description: "Transfer status" })
  @ApiNotFoundResponse({ description: "Transfer not found" })
  findOne(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ): Promise<Transfer> {
    return this.transfersService.findOne(id);
  }
}
