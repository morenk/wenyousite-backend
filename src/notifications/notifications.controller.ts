import { ParseBoolPipe, Controller, Get, Post, Patch, Delete, Param, Query, Req, Body } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { NotificationsService } from './notifications.service';
import { Auth, AuthRead } from '../auth/decorators/auth.decorator';
import { SetReadStatusDto } from './dto/set-read-status.dto';
import { MessageResponseDto } from '../common/dto/message-response.dto';
import {
  NotificationResponseDto,
  UnreadNotificationCountResponseDto,
} from './dto/notification-response.dto';
import { ApiCursorPaginatedResponse } from '../common/swagger/api-cursor-paginated-response.decorator';

/** 通知控制器：站内通知的查询、标记已读/未读、删除 */
@ApiTags('Notifications')
@Controller('notifications')
@ApiBearerAuth()
export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  /** 通知列表（cursor 分页，支持按类型过滤） */
  @Get()
  @AuthRead()
  @ApiOperation({ summary: '通知列表' })
  @ApiQuery({ name: 'cursor', required: false, description: '原样回传上一页游标，变更筛选后重置。仅未读模式使用不透明游标' })
  @ApiQuery({
    name: 'type',
    required: false,
    description: '按类型过滤，逗号分隔，如 type=mention,reply',
  })
  @ApiQuery({ name: 'unreadOnly', required: false, type: Boolean, description: '只返回有效未读，默认 false，可与类型筛选叠加' })
  @ApiCursorPaginatedResponse(NotificationResponseDto, '通知列表（cursor 分页，按时间倒序）')
  @ApiUnauthorizedResponse({ description: '未登录或 Token 无效' })
  async findAll(
    @Req() req: FastifyRequest,
    @Query('cursor') cursor?: string,
    @Query('type') type?: string,
    @Query('unreadOnly', new ParseBoolPipe({ optional: true })) unreadOnly?: unknown,
  ) {
    const user = req['user'] as { id: string };
    const types = type ? this.normalizeTypes(type) : undefined;
    return this.notificationsService.findAll(user.id, cursor, 20, types, unreadOnly === true);
  }

  /** 将旧通知类型映射为新类型，保证前端平滑过渡 */
  private normalizeTypes(raw: string): string[] {
    const mapping: Record<string, string> = {
      new_floor: 'new_post',
      subthread_created: 'new_post',
    };
    const normalized = raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => mapping[t] || t);
    return [...new Set(normalized)];
  }

  /** 未读通知数量 */
  @Get('unread')
  @AuthRead()
  @ApiOperation({ summary: '未读通知数' })
  @ApiOkResponse({ type: UnreadNotificationCountResponseDto, description: '{ unreadCount: number }' })
  @ApiUnauthorizedResponse({ description: '未登录或 Token 无效' })
  async unreadCount(@Req() req: FastifyRequest) {
    const user = req['user'] as { id: string };
    const count = await this.notificationsService.unreadCount(user.id);
    return { unreadCount: count };
  }

  /** 标记单条通知阅读状态（支持标记未读） */
  @Patch(':id')
  @Auth()
  @ApiOperation({ summary: '标记通知阅读状态' })
  @ApiOkResponse({ type: MessageResponseDto, description: '标记结果（已标记为已读 / 已标记为未读）' })
  @ApiUnauthorizedResponse({ description: '未登录或 Token 无效' })
  async setReadStatus(
    @Param('id') id: string,
    @Req() req: FastifyRequest,
    @Body() body: SetReadStatusDto,
  ) {
    const user = req['user'] as { id: string };
    await this.notificationsService.setReadStatus(id, user.id, body.isRead);
    return { message: body.isRead ? '已标记为已读' : '已标记为未读' };
  }

  /** 一键全部标记已读 */
  @Post('read-all')
  @Auth()
  @ApiOperation({ summary: '全部已读' })
  @ApiOkResponse({ type: MessageResponseDto, description: '全部已标记为已读' })
  @ApiUnauthorizedResponse({ description: '未登录或 Token 无效' })
  async markAllAsRead(@Req() req: FastifyRequest) {
    const user = req['user'] as { id: string };
    await this.notificationsService.markAllAsRead(user.id);
    return { message: '全部已标记为已读' };
  }

  /** 硬删除单条通知 */
  @Delete(':id')
  @Auth()
  @ApiOperation({ summary: '删除通知' })
  @ApiOkResponse({ type: MessageResponseDto, description: '已删除' })
  @ApiUnauthorizedResponse({ description: '未登录或 Token 无效' })
  async remove(@Param('id') id: string, @Req() req: FastifyRequest) {
    const user = req['user'] as { id: string };
    await this.notificationsService.remove(id, user.id);
    return { message: '已删除' };
  }
}
