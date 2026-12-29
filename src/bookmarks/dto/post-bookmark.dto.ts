import { ApiProperty } from '@nestjs/swagger';

export class PostBookmarkStateResponseDto {
  @ApiProperty()
  postId!: string;

  @ApiProperty()
  isBookmarked!: boolean;
}

export class PostBookmarkResponseDto {
  @ApiProperty()
  postId!: string;

  @ApiProperty()
  threadId!: string;

  @ApiProperty()
  subthreadId!: string;

  @ApiProperty()
  threadTitle!: string;

  @ApiProperty()
  subthreadTitle!: string;

  @ApiProperty({ type: String, nullable: true, description: '楼中楼的主楼层 ID' })
  parentPostId!: string | null;

  @ApiProperty({ type: Number, nullable: true, description: '主楼层编号；楼中楼返回其父层编号' })
  floorNumber!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: '楼中楼编号；主楼层为 null' })
  replyNumber!: number | null;

  @ApiProperty({ description: '当前可见正文的纯文本摘要' })
  preview!: string;

  @ApiProperty({ type: String, format: 'date-time', description: '收藏时间' })
  createdAt!: Date;
}
