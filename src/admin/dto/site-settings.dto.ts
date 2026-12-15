import { ApiPropertyOptional } from '@nestjs/swagger';
import { ValidateIf, IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateSiteSettingsDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: '读取设置时的 updatedAt，不匹配则返回 409',
  })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsDateString({ strict: true })
  expectedUpdatedAt?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  registrationPausedUntil?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  contentWritesPausedUntil?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 60, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  maintenanceTitle?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  maintenanceContent?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  maintenanceStartsAt?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  maintenanceEndsAt?: string | null;
}
