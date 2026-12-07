import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { inflateRawSync } from 'node:zlib';
import { ThreadExportService } from './thread-export.service';
import { ThreadExportDto, ThreadExportFormat } from './dto/thread-export.dto';
import { visiblePostWhere } from '../access/block-visibility.where';

async function entries(stream: NodeJS.ReadableStream): Promise<Map<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let offset = bytes.readUInt32LE(end + 16);
  const result = new Map<string, string>();
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    const length = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 46, offset + 46 + length).toString();
    const size = bytes.readUInt32LE(offset + 20);
    const local = bytes.readUInt32LE(offset + 42);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const content = bytes.subarray(start, start + size);
    result.set(
      name,
      (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(content) : content).toString(),
    );
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  return result;
}

function setup() {
  const createdAt = new Date('2026-12-07T01:00:00Z');
  const author = { username: '作者', deletedAt: null };
  const base = {
    author,
    createdAt,
    mediaAttachments: [],
    diceRolls: [],
    replyToPost: null,
    parentPostId: null,
    floorNumber: null,
  };
  const posts = [
    {
      ...base,
      id: 'body',
      kind: 'BODY',
      content:
        '[wenyousite-align-v1-center]: #\n## 章节\n\n<span data-wenyou-color-v1="#123456">**彩色**</span>\n\n```js\nconst foo_bar = 2 * 3;\n\n# > _ ~\n```',
    },
    { ...base, id: 'floor', kind: 'FLOOR', floorNumber: 1, content: '楼层正文' },
    {
      ...base,
      id: 'reply',
      kind: 'FLOOR',
      parentPostId: 'floor',
      replyToPost: { id: 'floor', author },
      content: '回复正文',
    },
  ];
  const thread = {
    id: 'thread',
    title: '导出样本',
    owner: author,
    createdAt,
    publishedAt: createdAt,
    categoryDefinition: { name: '创作' },
    topicTags: [],
    subthreads: [{ id: 'sub', title: '第一分区', posts }],
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ posts: 3n, bytes: 100n }]),
    thread: { findUnique: jest.fn().mockResolvedValue(thread) },
  };
  const database = {
    $transaction: jest
      .fn()
      .mockImplementation(async (callback: (value: typeof tx) => unknown) => callback(tx)),
  };
  const access = { assertAccessible: jest.fn(), assertCanManage: jest.fn() };
  const identities = { project: jest.fn() };
  const storage = {
    bucket: 'test-only',
    download: jest.fn().mockResolvedValue(Buffer.from('image')),
  };
  const stickers = { extract: jest.fn().mockReturnValue([]) };
  const fonts = { prepare: jest.fn().mockResolvedValue(new Map()) };
  const service = new ThreadExportService(
    database as never,
    access as never,
    storage as never,
    stickers as never,
    { get: () => 'https://wenyou.site' } as never,
    identities as never,
    fonts as never,
  );
  return { service, tx, database, access, identities, thread, posts, storage, stickers, fonts };
}

describe('完整导出 ZIP 与安全边界', () => {
  it.each([
    { durationMs: -1, size: 10 },
    { durationMs: 600001, size: 10 },
    { durationMs: 1000, size: -1 },
    { durationMs: 1000, size: 32 * 1024 * 1024 + 1 },
  ])('无效音频元数据或预算超限只保留名称 %#', async (metadata) => {
    const { service, posts, storage } = setup();
    const url = 'https://cdn.invalid/media/audio/sample.mp3';
    Object.assign(posts[0], {
      content: `[音频片段](${url})`,
      mediaAttachments: [
        {
          media: {
            ...metadata,
            url,
            key: 'audio',
            status: 'COMPLETED',
            purpose: 'RICH_CONTENT_AUDIO',
            contentType: 'audio/mpeg',
            deletionClaimedAt: null,
          },
        },
      ],
    });
    const files = await entries(
      (
        await service.createArchive('thread', 'owner', {
          ...new ThreadExportDto(),
          format: ThreadExportFormat.HTML,
        })
      ).stream,
    );
    expect(storage.download).not.toHaveBeenCalled();
    expect(files.get('导出样本.html')).toContain('音频片段');
    expect(files.get('导出样本.html')).not.toContain('<audio');
    expect(files.has('export-notes.txt')).toBe(true);
  });

  it('有效音频以本地 MP3 打包并显示原生控件', async () => {
    const { service, posts, storage } = setup();
    const url = 'https://cdn.invalid/media/audio/sample.mp3';
    Object.assign(posts[0], {
      content: `[音频片段](${url})`,
      mediaAttachments: [
        {
          media: {
            durationMs: 1000,
            size: 5,
            url,
            key: 'audio',
            status: 'COMPLETED',
            purpose: 'RICH_CONTENT_AUDIO',
            contentType: 'audio/mpeg',
            deletionClaimedAt: null,
          },
        },
      ],
    });
    const files = await entries(
      (
        await service.createArchive('thread', 'owner', {
          ...new ThreadExportDto(),
          format: ThreadExportFormat.HTML,
        })
      ).stream,
    );
    expect(storage.download).toHaveBeenCalledWith('audio', 'test-only', 32 * 1024 * 1024);
    expect(files.has('media/001-audio.mp3')).toBe(true);
    expect(files.get('导出样本.html')).toContain('<audio controls');
  });
  it.each([
    [ThreadExportFormat.HTML, ['html']],
    [ThreadExportFormat.TXT, ['txt']],
    [ThreadExportFormat.MARKDOWN, ['md']],
    [ThreadExportFormat.BOTH, ['md', 'txt']],
  ] as const)('%s 仅包含对应正文，HTML 不依赖样式能力请求头', async (format, extensions) => {
    const { service, tx } = setup();
    const archive = await service.createArchive('thread', 'owner', {
      ...new ThreadExportDto(),
      format,
      includeMedia: false,
    });
    const files = await entries(archive.stream);
    expect([...files.keys()].filter((name) => name.startsWith('导出样本.'))).toEqual(
      extensions.map((extension) => `导出样本.${extension}`),
    );
    if (format === ThreadExportFormat.HTML) {
      const html = files.get('导出样本.html')!;
      expect(html).toContain('text-align:center');
      expect(html).toContain('color:#123456');
      expect(html).toContain('foo_bar = 2 * 3;');
      expect(html).toContain('回复 @作者（第1楼）');
      expect(html).not.toContain('data-wenyou-');
    }
    if (format === ThreadExportFormat.TXT || format === ThreadExportFormat.BOTH) {
      const text = files.get('导出样本.txt')!;
      expect(text).toContain('【分区：第一分区】');
      expect(text).toContain('【第1楼');
      expect(text).toContain('回复 @作者（第1楼）');
      expect(text).toContain('const foo_bar = 2 * 3;\n\n# > _ ~');
    }
    expect(tx.thread.findUnique.mock.calls[0][0].include.subthreads.include.posts.where).toEqual(
      visiblePostWhere('owner'),
    );
  });

  it('源清单仍只由 v6 请求附带，邀请在源码和阅读副本均脱敏', async () => {
    const { service, posts } = setup();
    posts[0].content += '\n\n[邀请](/join/abcdefghijklmnop)';
    const options = {
      ...new ThreadExportDto(),
      format: ThreadExportFormat.HTML,
      includeMedia: false,
    };
    const first = await entries((await service.createArchive('thread', 'owner', options)).stream);
    expect(first.has('identity-sources.json')).toBe(false);
    const second = await entries(
      (await service.createArchive('thread', 'owner', options, 6)).stream,
    );
    expect(second.has('identity-sources.json')).toBe(true);
    expect(second.get('identity-sources.json')).toContain('markdownContractVersion');
    for (const value of second.values()) expect(value).not.toContain('abcdefghijklmnop');
  });

  it('安全显示身份，不将历史角色源码作为阅读正文', async () => {
    const { service, posts, identities } = setup();
    posts[0].content = '[@旧称](/users/user-one?rpIdentityId=identity-one)';
    identities.project.mockImplementation(async () =>
      Object.assign(posts[0], {
        mentionIdentities: [
          {
            userId: 'user-one',
            label: '旧称',
            displayName: '当前账号',
            sourceHref: '/users/user-one?rpIdentityId=identity-one',
          },
        ],
      }),
    );
    const files = await entries(
      (
        await service.createArchive(
          'thread',
          'owner',
          { ...new ThreadExportDto(), format: ThreadExportFormat.HTML, includeMedia: false },
          6,
        )
      ).stream,
    );
    expect(files.get('导出样本.html')).toContain('@当前账号');
    expect(files.get('导出样本.html')).not.toContain('旧称');
    expect(files.get('identity-sources.json')).toContain('旧称');
  });

  it.each([new ForbiddenException(), new NotFoundException()])(
    '访问拒绝时不查询正文、媒体或字体',
    async (error) => {
      const { service, access, database, storage, fonts } = setup();
      access.assertCanManage.mockRejectedValue(error);
      await expect(service.createArchive('thread', 'viewer', new ThreadExportDto())).rejects.toBe(
        error,
      );
      expect(database.$transaction).not.toHaveBeenCalled();
      expect(storage.download).not.toHaveBeenCalled();
      expect(fonts.prepare).not.toHaveBeenCalled();
    },
  );

  it('未发布和软删除查询为空时返回 404，失败后释放名额', async () => {
    const { service, tx, thread } = setup();
    tx.thread.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.createArchive('thread', 'owner', new ThreadExportDto()),
    ).rejects.toMatchObject({ status: 404 });
    expect(tx.thread.findUnique.mock.calls[0][0].where).toMatchObject({
      published: true,
      deletedAt: null,
    });
    tx.thread.findUnique.mockResolvedValue(thread);
    expect(
      (
        await entries(
          (await service.createArchive('thread', 'owner', new ThreadExportDto())).stream,
        )
      ).size,
    ).toBeGreaterThan(0);
  });

  it('旧元信息开关保留，不含媒体重试不会触发下载', async () => {
    const { service, storage } = setup();
    const files = await entries(
      (
        await service.createArchive('thread', 'owner', {
          ...new ThreadExportDto(),
          format: ThreadExportFormat.TXT,
          includeAuthors: false,
          includeTimestamps: false,
          includeFloorNumbers: false,
          includeReplyTargets: false,
          includeMedia: false,
        })
      ).stream,
    );
    const text = files.get('导出样本.txt')!;
    expect(text).not.toContain('作者');
    expect(text).not.toContain('2026-12-07');
    expect(text).not.toContain('第1楼');
    expect(storage.download).not.toHaveBeenCalled();
  });
});
