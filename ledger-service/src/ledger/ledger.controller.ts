import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import {
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";

import { CreatePostingDto } from "./ledger.dto";
import { LedgerService, TransferStatus } from "./ledger.service";
import { LedgerAccount, Transfer } from "./ledger.schema";

@ApiTags("ledger")
@Controller()
export class LedgerController {
  constructor(private readonly ledgerService: LedgerService) {}

  @Get("balances/:accountId")
  @ApiOperation({ summary: "Get an account balance in minor units" })
  @ApiOkResponse({ description: "Account balance" })
  @ApiNotFoundResponse({ description: "Ledger account not found" })
  getBalance(
    @Param("accountId", new ParseUUIDPipe({ version: "4" })) accountId: string,
  ): Promise<LedgerAccount> {
    return this.ledgerService.getBalance(accountId);
  }

  @Post("postings")
  @ApiOperation({
    summary: "Create a double-entry transfer (debit + credit)",
    description:
      "Atomically debits fromAccountId and credits toAccountId. Idempotent on transferId.",
  })
  @ApiCreatedResponse({ description: "Transfer completed" })
  createPosting(@Body() dto: CreatePostingDto): Promise<Transfer> {
    return this.ledgerService.createPosting(dto);
  }

  @Get("transfers/:transferId")
  @ApiOperation({ summary: "Get transfer status with its double-entry postings" })
  @ApiOkResponse({ description: "Transfer status" })
  @ApiNotFoundResponse({ description: "Transfer not found" })
  getTransfer(
    @Param("transferId", new ParseUUIDPipe({ version: "4" }))
    transferId: string,
  ): Promise<TransferStatus> {
    return this.ledgerService.getTransfer(transferId);
  }
}
