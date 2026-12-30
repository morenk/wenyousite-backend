import { MediaDisplayResponseDto } from '../../media/dto/media-display.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const DIRECT_CONVERSATION_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'CANCELED',
] as const;

export const DIRECT_REQUEST_DIRECTIONS = ['NONE', 'INCOMING', 'OUTGOING'] as const;

export class DirectMessageUserResponseDto {
  @ApiPropertyOptional({ type: MediaDisplayResponseDto, nullable: true, description: '头像完整 WebP 展示资源；avatar 保留来源身份' })
  avatarDisplay?: MediaDisplayResponseDto | null;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty({ type: String, nullable: true })
  avatar!: string | null;

  @ApiProperty()
  isDeactivated!: boolean;
}

export class DirectMessageMediaResponseDto {
  @ApiPropertyOptional({ type: MediaDisplayResponseDto, nullable: true, description: '完整 WebP 展示资源；缺少或为空时为兼容历史媒体' })
  display?: MediaDisplayResponseDto | null;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  url!: string;

  @ApiProperty({ type: String, nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  mediumUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  contentType!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  width!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  height!: number | null;

  @ApiProperty()
  animated!: boolean;
}

export class DirectMessageStickerResponseDto extends DirectMessageMediaResponseDto {
  @ApiProperty()
  frameCount!: number;

  @ApiProperty()
  durationMs!: number;
}

export class DirectMessageQuoteResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  senderId!: string;

  @ApiProperty({ type: String, nullable: true, description: '脱敏纯文本摘要，原消息撤回后为 null' })
  contentPreview!: string | null;

  @ApiProperty()
  isRecalled!: boolean;
}

export class DirectMessageResponseDto {
  @ApiPropertyOptional({ type: DirectMessageQuoteResponseDto, nullable: true, description: '原消息的一层实时引用，不包含附件地址' })
  replyTo?: DirectMessageQuoteResponseDto | null;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  conversationId!: string;

  @ApiProperty()
  senderId!: string;

  @ApiProperty()
  recipientId!: string;

  @ApiProperty({ type: String, nullable: true })
  content!: string | null;

  @ApiProperty({ type: DirectMessageMediaResponseDto, nullable: true })
  media!: DirectMessageMediaResponseDto | null;

  @ApiProperty({ type: DirectMessageStickerResponseDto, nullable: true })
  sticker!: DirectMessageStickerResponseDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  recalledAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class DirectMessagePreviewResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  senderId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: '去除传送门语法并隐藏邀请 token 后的纯文本预览，最多 120 字符',
  })
  contentPreview!: string | null;

  @ApiProperty()
  hasImage!: boolean;

  @ApiProperty()
  hasSticker!: boolean;

  @ApiProperty()
  isRecalled!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class DirectConversationResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true, description: '仅会话详情提供本人最早未读消息 ID，无未读或请求态为 null' })
  firstUnreadMessageId?: string | null;

  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: DIRECT_CONVERSATION_STATUSES })
  status!: (typeof DIRECT_CONVERSATION_STATUSES)[number];

  @ApiProperty({ enum: DIRECT_REQUEST_DIRECTIONS })
  requestDirection!: (typeof DIRECT_REQUEST_DIRECTIONS)[number];

  @ApiProperty({ type: DirectMessageUserResponseDto })
  otherUser!: DirectMessageUserResponseDto;

  @ApiProperty({ type: DirectMessagePreviewResponseDto, nullable: true })
  lastMessage!: DirectMessagePreviewResponseDto | null;

  @ApiProperty({ minimum: 0 })
  unreadCount!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastMessageAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty()
  canSend!: boolean;

  @ApiProperty()
  canAccept!: boolean;

  @ApiProperty()
  canDecline!: boolean;

  @ApiProperty()
  isBlocked!: boolean;
}

export const DIRECT_CONTACT_STATES = [
  'NEW',
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'CANCELED',
  'UNAVAILABLE',
] as const;

export class DirectConversationLookupResponseDto {
  @ApiProperty({ enum: DIRECT_CONTACT_STATES })
  contactState!: (typeof DIRECT_CONTACT_STATES)[number];

  @ApiProperty()
  canInitiate!: boolean;

  @ApiProperty({ type: DirectConversationResponseDto, nullable: true })
  conversation!: DirectConversationResponseDto | null;
}

export class DirectConversationStartResponseDto {
  @ApiProperty({ type: DirectConversationResponseDto })
  conversation!: DirectConversationResponseDto;

  @ApiProperty({ type: DirectMessageResponseDto })
  message!: DirectMessageResponseDto;
}

export class DirectUnreadCountResponseDto {
  @ApiProperty({ minimum: 0 })
  unreadMessageCount!: number;

  @ApiProperty({ minimum: 0 })
  pendingRequestCount!: number;

  @ApiProperty({ minimum: 0 })
  total!: number;
}

export class DirectMessageRecallResponseDto {
  @ApiProperty()
  message!: string;

  @ApiProperty()
  conversationCanceled!: boolean;
}
