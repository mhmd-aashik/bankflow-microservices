import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from "class-validator";

export class CreatePostingDto {
  @ApiProperty({
    format: "uuid",
    description: "Idempotency key for this transfer",
    example: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  })
  @IsUUID("4")
  transferId: string;

  @ApiProperty({ format: "uuid", example: "11111111-1111-4111-8111-111111111111" })
  @IsUUID("4")
  fromAccountId: string;

  @ApiProperty({ format: "uuid", example: "22222222-2222-4222-8222-222222222222" })
  @IsUUID("4")
  toAccountId: string;

  @ApiProperty({
    type: "integer",
    minimum: 1,
    description: "Amount in integer minor units (e.g. cents)",
    example: 2500,
  })
  @IsInt()
  @Min(1)
  amount: number;

  @ApiPropertyOptional({ example: "USD", default: "USD" })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
