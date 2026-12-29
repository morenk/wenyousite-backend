import { PostBookmarksController } from './post-bookmarks.controller';
import { PostBookmarksService } from './post-bookmarks.service';
import { Module } from '@nestjs/common';
import { BookmarksService } from './bookmarks.service';
import { BookmarksController } from './bookmarks.controller';

/** 收藏模块：主题帖收藏 */
@Module({
  controllers: [BookmarksController, PostBookmarksController],
  providers: [BookmarksService, PostBookmarksService],
  exports: [BookmarksService],
})
export class BookmarksModule {}
