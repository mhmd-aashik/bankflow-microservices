import { ApiProperty } from '@nestjs/swagger';

export class AccountResponseDto {
  @ApiProperty({
    format: 'uuid',
    example: '11111111-1111-4111-8111-111111111111',
  })
  id: string;

  @ApiProperty({ example: 'BF-0000000001' })
  accountNumber: string;

  @ApiProperty({ example: 'Alice Johnson' })
  holderName: string;

  @ApiProperty({ example: 'alice.johnson@example.com' })
  email: string;

  @ApiProperty({ example: 'USD' })
  currency: string;

  @ApiProperty({ enum: ['active', 'suspended', 'closed'], example: 'active' })
  status: 'active' | 'suspended' | 'closed';

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt: Date;
}
