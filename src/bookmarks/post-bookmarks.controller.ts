import { Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags,
} from '@nestjs/swagger';
import { Auth, AuthRead } from '../auth/decorators/auth.decorator';
import { CurrentUser, CurrentUserPayload } from '../auth/decorators/current-user.decorator';
import { CursorPaginationDto } from '../common/dto/pagination.dto';
import { ApiCursorPaginatedResponse } from '../common/swagger/api-cursor-paginated-response.decorator';
import { PostBookmarkResponseDto, PostBookmarkStateResponseDto } from './dto/post-bookmark.dto';
import { PostBookmarksService } from './post-bookmarks.service';

@ApiTags('Post Bookmarks')
@ApiBearerAuth()
@Controller('post-bookmarks')
export class PostBookmarksController {
  constructor(private readonly bookmarks: PostBookmarksService) {}

  @Get()
  @AuthRead()
  @ApiOperation({ summary: '我的私有楼层收藏，仅含当前可见的楼层及楼中楼' })
  @ApiCursorPaginatedResponse(PostBookmarkResponseDto, '按收藏时间倒序')
  findAll(@CurrentUser() user: CurrentUserPayload, @Query() query: CursorPaginationDto) {
    return this.bookmarks.findAll(user.id, query);
  }

  @Get(':postId')
  @AuthRead()
  @ApiOperation({ summary: '本人对指定楼层的收藏状态' })
  @ApiOkResponse({ type: PostBookmarkStateResponseDto })
  @ApiNotFoundResponse({ description: '楼层不存在或不可见' })
  status(@CurrentUser() user: CurrentUserPayload, @Param('postId') postId: string) {
    return this.bookmarks.status(user.id, postId);
  }

  @Put(':postId')
  @Auth()
  @ApiOperation({ summary: '收藏楼层或楼中楼，重复请求不改变收藏时间' })
  @ApiOkResponse({ type: PostBookmarkStateResponseDto })
  @ApiNotFoundResponse({ description: '楼层不存在或不可见' })
  save(@CurrentUser() user: CurrentUserPayload, @Param('postId') postId: string) {
    return this.bookmarks.save(user.id, postId);
  }

  @Delete(':postId')
  @Auth()
  @ApiOperation({ summary: '取消本人的楼层收藏，目标失效或已取消时同样成功' })
  @ApiOkResponse({ type: PostBookmarkStateResponseDto })
  remove(@CurrentUser() user: CurrentUserPayload, @Param('postId') postId: string) {
    return this.bookmarks.remove(user.id, postId);
  }
}
