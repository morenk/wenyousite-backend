import { PostBookmarksService } from './post-bookmarks.service';
import { publishedThreadVisibilityWhere } from '../access/thread-visibility.where';
import { visiblePostWhere } from '../access/block-visibility.where';
import { ErrorCode } from '../common/exceptions/error-codes';

describe('私有楼层收藏', () => {
  const db = {
    postBookmark: { findMany: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn() },
    post: { findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new PostBookmarksService(db as never);
  const where = { kind: 'FLOOR', ...visiblePostWhere('me'), thread: publishedThreadVisibilityWhere('me') };
  beforeEach(() => {
    jest.clearAllMocks();
    db.$transaction.mockImplementation((callback) => callback(db));
  });

  it('只保存本人可见楼层且写入幂等，取消时不查询原楼内容', async () => {
    db.post.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'p' });
    await expect(service.save('me', 'p')).rejects.toMatchObject({ errorCode: ErrorCode.POST_NOT_FOUND });
    expect(db.postBookmark.createMany).not.toHaveBeenCalled();
    expect(db.post.findFirst.mock.calls[0][0].where).toEqual({ ...where, id: 'p' });
    await service.save('me', 'p');
    expect(db.postBookmark.createMany).toHaveBeenCalledWith({ data: [{ userId: 'me', postId: 'p' }], skipDuplicates: true });
    await service.remove('me', 'p');
    expect(db.postBookmark.deleteMany).toHaveBeenCalledWith({ where: { postId: 'p', userId: 'me' } });
  });

  it('列表过滤先于分页，保留父层和回复定位，游标不依赖原记录', async () => {
    const row = {
      id: 'b', createdAt: new Date(),
      post: {
        id: 'reply', parentPostId: 'p', parentPost: { floorNumber: 8 }, replyNumber: 5,
        content: '**文字**', thread: { title: '主题' }, subthread: { title: '主线' },
      },
    };
    db.postBookmark.findMany.mockResolvedValueOnce([row, { ...row, id: 'a' }]).mockResolvedValueOnce([]);
    const page = await service.findAll('me', { limit: 1 });
    expect(page.items).toMatchObject([{ postId: 'reply', parentPostId: 'p', floorNumber: 8, replyNumber: 5, preview: '文字' }]);
    expect(db.postBookmark.findMany.mock.calls[0][0].where).toEqual({ userId: 'me', post: where });
    await service.findAll('me', { limit: 1, cursor: page.pagination.cursor! });
    expect(db.postBookmark.findMany.mock.calls[1][0].where.OR[1]).toEqual({ createdAt: row.createdAt, id: { lt: 'b' } });
    await expect(service.findAll('me', { limit: 1, cursor: '!!' })).rejects.toMatchObject({ errorCode: ErrorCode.INVALID_CURSOR });
  });
});
