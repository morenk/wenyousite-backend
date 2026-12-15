import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { IsCuid } from '../../common/decorators/is-cuid.decorator';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateAdminInviteDto {
  @ApiProperty({ description: '现有温油账号 ID' })
  @IsCuid()
  userId!: string;
}

export class AdminAccountReasonDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class TransferSuperAdminDto extends AdminAccountReasonDto {
  @ApiProperty({ description: '接任超级管理员的现有管理员 ID' })
  @IsCuid()
  userId!: string;
}
