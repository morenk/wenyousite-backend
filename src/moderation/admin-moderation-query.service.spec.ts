import { AuditAction, AuditTargetType, UserRole, UserSanctionType } from '@prisma/client';
import { ErrorCode } from '../common/exceptions/error-codes';
import { PrismaService } from '../prisma/prisma.service';
import { AdminModerationQueryService } from './admin-moderation-query.service';

describe('AdminModerationQueryService', () => {
  const prisma = {
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    auditLog: { findMany: jest.fn() },
    thread: { findMany: jest.fn() },
    post: { findMany: jest.fn() },
    moment: { findMany: jest.fn() },
    momentComment: { findMany: jest.fn() },
  };
  let service: AdminModerationQueryService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AdminModerationQueryService(prisma as unknown as PrismaService);
  });

  it('用户列表支持角色、处罚状态和关键词筛选并返回游标', async () => {
    const endsAt = new Date(Date.now() + 60_000);
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'user-2',
        email: 'second@example.com',
        username: 'second',
        role: UserRole.USER,
        createdAt: new Date(),
        sanctions: [
          {
            id: 'sanction-1',
            type: UserSanctionType.SUSPENSION,
            reason: 'test',
            startsAt: new Date(),
            endsAt,
            revokedAt: null,
            reportId: null,
          },
        ],
      },
      {
        id: 'user-1',
        email: 'first@example.com',
        username: 'first',
        role: UserRole.USER,
        createdAt: new Date(),
        sanctions: [],
      },
    ]);

    const result = await service.listUsers({
      q: 'example',
      role: UserRole.USER,
      status: 'SUSPENDED',
      limit: 1,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'user-2',
      moderationStatus: 'SUSPENDED',
      currentSanction: { id: 'sanction-1' },
    });
    expect(result.pagination).toEqual({ cursor: 'user-2', hasMore: true });
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          role: UserRole.USER,
          sanctions: { some: expect.objectContaining({ type: UserSanctionType.SUSPENSION }) },
        }),
      }),
    );
  });

  it('用户详情返回派生的永久封禁状态', async () => {
    prisma.user.findUnique.mockResolvedValue({
      bio: null,
      level: 1,
      dailyActivities: [],
      _count: { ownedThreads: 2, posts: 3, moments: 4, momentComments: 5 },
      id: 'user-1',
      email: 'u@example.com',
      username: 'user',
      role: UserRole.USER,
      createdAt: new Date(),
      sanctions: [
        {
          id: 'sanction-1',
          type: UserSanctionType.BAN,
          reason: 'test',
          startsAt: new Date(),
          endsAt: null,
          revokedAt: null,
          reportId: null,
        },
      ],
    });

    await expect(service.getUser('user-1')).resolves.toMatchObject({
      moderationStatus: 'BANNED',
    });
  });

  it('用户不存在时返回稳定错误码', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.getUser('missing')).rejects.toMatchObject({
      errorCode: ErrorCode.USER_NOT_FOUND,
    });
  });

  it('按当前删除状态聚合隐藏内容并标出父级导致的恢复阻塞', async () => {
    const threadHiddenAt = new Date('2026-08-14T10:00:00.000Z');
    const postHiddenAt = new Date('2026-08-14T09:00:00.000Z');
    prisma.thread.findMany.mockResolvedValue([
      {
        id: 'thread-1',
        title: '被隐藏的主题',
        published: true,
        visibility: 'PUBLIC',
        deletedAt: threadHiddenAt,
        removalReason: '主题处置理由',
        removedById: 'admin-1',
        owner: { id: 'user-1', username: '楼主' },
      },
    ]);
    prisma.post.findMany.mockResolvedValue([
      {
        id: 'post-1',
        content: '被隐藏的楼层内容',
        parentPostId: null,
        deletedAt: postHiddenAt,
        removalReason: '楼层处置理由',
        removedById: 'admin-1',
        author: { id: 'user-2', username: '作者' },
        thread: {
          id: 'thread-2',
          title: '父主题',
          published: true,
          visibility: 'PUBLIC',
          deletedAt: threadHiddenAt,
        },
        subthread: { deletedAt: null },
      },
    ]);
    prisma.moment.findMany.mockResolvedValue([]);
    prisma.momentComment.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([{ id: 'admin-1', username: '站务' }]);

    const result = await service.listHiddenContent({ limit: 20 });

    expect(result.items).toEqual([
      expect.objectContaining({
        targetType: 'THREAD',
        targetId: 'thread-1',
        canRestore: true,
        moderator: { id: 'admin-1', username: '站务' },
      }),
      expect.objectContaining({
        targetType: 'POST',
        targetId: 'post-1',
        canRestore: false,
        restoreBlockedReason: '父级内容仍不可见，请先恢复父级内容',
      }),
    ]);
    expect(result.pagination.hasMore).toBe(false);
    expect(result.pagination.cursor).toEqual(expect.any(String));
    expect(prisma.thread.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ removalSource: 'ADMIN', deletedAt: { not: null } }),
      }),
    );
  });

  it('拒绝形状无效的隐藏内容游标', async () => {
    await expect(service.listHiddenContent({ cursor: 'not-a-cursor' })).rejects.toMatchObject({
      errorCode: ErrorCode.INVALID_CURSOR,
      status: 400,
    });
  });

  it('审计列表支持组合过滤和游标分页', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      { id: 'audit-2', action: AuditAction.CONTENT_HIDDEN },
      { id: 'audit-1', action: AuditAction.CONTENT_HIDDEN },
    ]);
    const result = await service.listAuditLogs({
      action: AuditAction.CONTENT_HIDDEN,
      targetType: AuditTargetType.POST,
      targetId: 'post-1',
      actorId: 'admin-1',
      createdAfter: '2026-01-01T00:00:00.000Z',
      createdBefore: '2027-01-01T00:00:00.000Z',
      limit: 1,
    });

    expect(result.pagination).toEqual({ cursor: 'audit-2', hasMore: true });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          action: AuditAction.CONTENT_HIDDEN,
          targetType: AuditTargetType.POST,
          targetId: 'post-1',
          actorId: 'admin-1',
        }),
      }),
    );
  });

  it('审计列表与导出拒绝倒置的时间范围', async () => {
    const query = { createdAfter: '2026-06-02T01:00:00Z', createdBefore: '2026-06-01T00:00:00Z' };
    prisma.auditLog.findMany.mockResolvedValue([]);
    await expect(service.listAuditLogs(query)).rejects.toMatchObject({
      errorCode: ErrorCode.BAD_REQUEST,
    });
    await expect(service.exportAuditLogs(query)).rejects.toMatchObject({
      errorCode: ErrorCode.BAD_REQUEST,
    });
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('审核历史中旧站务通知不回传已记录的私密正文，CSV 与列表保持相同处理', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      {
        id: 'log',
        action: AuditAction.SYSTEM_NOTIFICATION_SENT,
        targetType: AuditTargetType.SYSTEM_NOTIFICATION,
        createdAt: new Date(0),
        metadata: { content: '历史私密正文', recipientCount: 3 },
      },
    ]);
    const rows = await service.listAuditLogs({});
    expect(rows.items[0].metadata).toEqual({ recipientCount: 3 });
    expect(await service.exportAuditLogs({})).not.toContain('历史私密正文');
  });
});
