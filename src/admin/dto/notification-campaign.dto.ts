import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { NotificationCampaignStatus } from '@prisma/client';
import {
  ArrayNotEmpty,
  IsArray,
  IsObject,
  ValidateIf,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CursorPaginationDto } from '../../common/dto/pagination.dto';

import { IsCuid } from '../../common/decorators/is-cuid.decorator';

export class NotificationAudienceDto {
  @ApiPropertyOptional({ enum: ['USER', 'ADMIN', 'SUPER_ADMIN'], isArray: true, minItems: 1 })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(['USER', 'ADMIN', 'SUPER_ADMIN'], { each: true })
  roles?: Array<'USER' | 'ADMIN' | 'SUPER_ADMIN'>;
}

class NotificationDestinationDto {
  @ApiPropertyOptional({ enum: ['THREAD'] })
  @ValidateIf(hasDestination)
  @IsIn(['THREAD'])
  destinationType?: 'THREAD';

  @ApiPropertyOptional({ description: '已发布的公开主题帖 CUID，与 destinationType 同时提供' })
  @ValidateIf(hasDestination)
  @IsCuid()
  destinationId?: string;
}

function hasDestination(dto: NotificationDestinationDto): boolean {
  return dto.destinationType !== undefined || dto.destinationId !== undefined;
}

export class PreviewNotificationCampaignDto extends IntersectionType(
  NotificationAudienceDto,
  NotificationDestinationDto,
) {}

export class CreateNotificationCampaignDto extends NotificationDestinationDto {
  @ApiProperty({ minLength: 1, maxLength: 60 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  title!: string;

  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  content!: string;

  @ApiProperty({ format: 'date-time' })
  @IsDateString({ strict: true })
  scheduledAt!: string;

  @ApiPropertyOptional({ type: NotificationAudienceDto })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => NotificationAudienceDto)
  audience?: NotificationAudienceDto;
}

export class NotificationCampaignQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ description: '标题或正文关键词' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: NotificationCampaignStatus })
  @IsOptional()
  @IsEnum(NotificationCampaignStatus)
  status?: NotificationCampaignStatus;

  @ApiPropertyOptional({ enum: ['THREAD', 'NONE'], description: '是否配置主题帖跳转目标' })
  @IsOptional()
  @IsIn(['THREAD', 'NONE'])
  destination?: 'THREAD' | 'NONE';
}
