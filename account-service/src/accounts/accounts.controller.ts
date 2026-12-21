import { Controller, Get, Param, ParseUUIDPipe } from "@nestjs/common";
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";

import { AccountResponseDto } from "./dto/account-response.dto";
import { AccountsService } from "./accounts.service";
import { Account } from "./account.schema";

@ApiTags("accounts")
@Controller("accounts")
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  @ApiOperation({ summary: "List all accounts" })
  @ApiOkResponse({ type: AccountResponseDto, isArray: true })
  findAll(): Promise<Account[]> {
    return this.accountsService.findAll();
  }

  @Get(":id")
  @ApiOperation({ summary: "Get an account by ID" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: AccountResponseDto })
  @ApiNotFoundResponse({ description: "Account not found" })
  findOne(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ): Promise<Account> {
    return this.accountsService.findOne(id);
  }
}
