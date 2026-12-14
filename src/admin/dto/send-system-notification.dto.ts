import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { UserRole } from '@prisma/client';
import { IsCuid } from '../../common/decorators/is-cuid.decorator';
import { CursorPaginationDto } from '../../common/dto/pagination.dto';

/** 兼容自定义结构化数据；仅约束用于展示的系统通知标题。 */
@ValidatorConstraint({ name: 'systemNotificationPayload', async: false })
class SystemNotificationPayload implements ValidatorConstraintInterface {
  validate(payload: Record<string, unknown>): boolean {
    const title = payload?.title;
    if (title == null) return true;
    return typeof title === 'string' && title.trim().length > 0 && [...title.trim()].length <= 60;
  }

  defaultMessage(): string {
    return '通知标题应为 1 至 60 个字符';
  }
}

class UserConditionDto {
  @ApiPropertyOptional({ description: '角色筛选', isArray: true, minItems: 1, enum: UserRole })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(UserRole, { each: true })
  role?: UserRole[];

  @ApiPropertyOptional({ description: '注册时间起始（ISO 8601）' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsDateString({ strict: true })
  createdAfter?: string;

  @ApiPropertyOptional({ description: '注册时间截止（ISO 8601）' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsDateString({ strict: true })
  createdBefore?: string;
}

export class SendSystemNotificationDto {
  @ApiProperty({ description: '通知正文', minLength: 1, maxLength: 1000 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  content: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    properties: { title: { type: 'string', nullable: true, minLength: 1, maxLength: 60 } },
    description: '兼容旧结构化数据。title 为可选的系统通知标题，1 至 60 个字符',
  })
  @IsOptional()
  @IsObject()
  @Validate(SystemNotificationPayload)
  payload?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: '手动指定接收者，优先于条件筛选',
    isArray: true,
    type: String,
    minItems: 1,
    maxItems: 100,
  })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsCuid({ each: true })
  recipientIds?: string[];

  @ApiPropertyOptional({ description: '用户筛选条件（与接收者同时省略时全站广播）' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => UserConditionDto)
  conditions?: UserConditionDto;

  @ApiPropertyOptional({ description: '已发布的公开主题帖 CUID' })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsCuid()
  threadId?: string;
}

export class SystemNotificationHistoryQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ maxLength: 256, description: '服务端返回的分页游标' })
  @MaxLength(256)
  declare cursor?: string;

  @ApiPropertyOptional({ enum: ['DIRECT'], description: '仅查看即时发送记录' })
  @IsOptional()
  @IsIn(['DIRECT'])
  source?: 'DIRECT';
}

export class NotificationUserSearchDto {
  @ApiProperty({ description: '用户名、邮箱关键词或精确用户 ID', minLength: 1, maxLength: 254 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(254)
  q!: string;
}
