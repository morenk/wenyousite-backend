import { projectTextColors, projectTextFonts, stripTextStyles } from '../common/text-colors';
import { IdentityProjectionService } from '../thread-identities/identity-projection.service';
import { visiblePostWhere, visibleThreadOwnerWhere, unblockedUserSql } from '../access/block-visibility.where';
import { Injectable, HttpException, HttpStatus, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import archiver, { type Archiver } from 'archiver';
import { PassThrough } from 'node:stream';
import { PrismaService } from '../prisma/prisma.service';
import { ThreadAccessService } from '../access/thread-access.service';
import { ObjectStorageService } from '../storage/object-storage.service';
import {
  StickerContentService,
  type MarkdownImageToken,
} from '../stickers/sticker-content.service';
import {
  decodeInternalReferenceLabel,
  formatInternalReferencePreview,
  parseInternalReference,
  INTERNAL_REFERENCE_DEFAULT_LABEL,
  INTERNAL_REFERENCE_INVITE_PREVIEW_LABEL,
} from '../common/internal-reference';
import { DEACTIVATED_USER_NAME } from '../common/user-summary';
import { ErrorCode } from '../common/exceptions/error-codes';
import { BusinessException, notFound } from '../common/exceptions/business.exception';
import { ThreadExportFormat, type ThreadExportDto } from './dto/thread-export.dto';
import { authorSelect, notDeleted } from '../common/prisma-helpers';
import { threadCategoryInfoSelect } from '../taxonomy/thread-category-info';

const EXPORT_POST_LIMIT = 10_000;
const EXPORT_TEXT_BYTES = 16 * 1024 * 1024;
const EXPORT_MEDIA_BYTES = 64 * 1024 * 1024;

const exportThreadInclude = (viewerId: string) => ({
  owner: { select: authorSelect },
  categoryDefinition: { select: threadCategoryInfoSelect },
  topicTags: { include: { tag: { select: { name: true } } } },
  subthreads: {
    where: notDeleted,
    orderBy: { sortOrder: 'asc' as const },
    include: {
      posts: {
        where: visiblePostWhere(viewerId),
        orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
        include: {
          author: { select: authorSelect },
          diceRolls: { orderBy: { createdAt: 'asc' as const } },
          replyToPost: { where: visiblePostWhere(viewerId), select: { id: true, author: { select: authorSelect } } },
          mediaAttachments: {
            orderBy: { sortOrder: 'asc' as const },
            include: {
              media: {
                select: { url: true, key: true, contentType: true, status: true },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ThreadInclude);

type ExportThread = Prisma.ThreadGetPayload<{ include: ReturnType<typeof exportThreadInclude> }>;
type ExportPost = ExportThread['subthreads'][number]['posts'][number];

export interface ThreadExportOptions {
  format: ThreadExportFormat;
  includeAuthors: boolean;
  includeTimestamps: boolean;
  includeFloorNumbers: boolean;
  includeReplyTargets: boolean;
  includeSourceLinks: boolean;
  includeMedia: boolean;
}

export interface PreparedAsset {
  path: string;
  buffer: Buffer;
}

export interface ThreadExportDiceRoll {
  nodeId: string;
  notation: string;
  total: number;
  results: number[];
}

export interface RenderContext {
  options: ThreadExportOptions;
  assets: ReadonlyMap<string, PreparedAsset>;
  warnings: Set<string>;
  webUrl: string;
  diceRolls: ReadonlyArray<ThreadExportDiceRoll>;
}

interface RenderedPost {
  post: ExportPost;
  markdown: string;
}

const IMAGE_PATTERN = /!\[([^\]\n]*)\]\(\s*([^\s)]+)(?:\s+["']([^"'\n]*)["'])?\s*\)/gu;
const DICE_PATTERN = /\[\[dice:v1:([0-9a-f-]{36}):([^\]\r\n]{1,32})\]\]/giu;
const ALIGNMENT_PATTERN = /^\[wenyousite-align-v\d+-[a-z][a-z-]*\]: #[\t ]*(?:\n|$)/gmu;
const MARKDOWN_INTERNAL_LINK_PATTERN = /\[((?:\\.|[^\]\\\r\n])+)\]\(([^)\r\n]+)\)/gu;
const INVITE_LINK_PATTERN =
  /(?:https:\/\/(?:www\.)?wenyou\.site)?\/join\/[A-Za-z0-9_-]{16}(?:[?#][^\s<>()\]}"']*)?/giu;
const EXPORT_MEDIA_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};
const EXPORT_FILENAME_FALLBACK = '未命名主题帖';
const EXPORT_FILENAME_MAX_LENGTH = 80;
const EXPORT_FILENAME_UNSAFE_PATTERN = /[\p{Cc}<>:"/\\|?*]/gu;
const EXPORT_FILENAME_RESERVED_PATTERN = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;
const EXPORT_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatExportTime(value: Date): string {
  const parts = Object.fromEntries(
    EXPORT_TIME_FORMATTER.formatToParts(value).map(({ type, value: part }) => [type, part]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}（北京时间）`;
}

export function getExportMediaExtension(contentType: string | null): string {
  const mediaType = contentType?.split(';', 1)[0].trim().toLowerCase();
  if (!mediaType) return '.bin';
  return EXPORT_MEDIA_EXTENSIONS[mediaType] ?? '.bin';
}

export function getExportFilenameStem(title: string | null): string {
  const normalized = title?.normalize('NFKC').trim() ?? '';
  const cleaned = Array.from(
    normalized
      .replace(EXPORT_FILENAME_UNSAFE_PATTERN, ' ')
      .replace(/\s+/gu, ' ')
      .replace(/^[. ]+|[. ]+$/gu, ''),
  )
    .slice(0, EXPORT_FILENAME_MAX_LENGTH)
    .join('')
    .replace(/[. ]+$/u, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') return EXPORT_FILENAME_FALLBACK;
  if (EXPORT_FILENAME_RESERVED_PATTERN.test(cleaned)) {
    return Array.from(`主题帖-${cleaned}`).slice(0, EXPORT_FILENAME_MAX_LENGTH).join('');
  }
  return cleaned;
}

/**
 * 公开的纯转换函数，便于在不连接数据库时验证协议降级。
 * ponytail: 先将单次导出的媒体缓存在内存；若档案大小成为实际瓶颈，再改成逐项流式写入。
 */
export function renderExportContent(content: string, context: RenderContext): string {
  let rendered = formatReferences(content, context.options.includeSourceLinks, context.webUrl);
  rendered = replaceVisible(rendered, DICE_PATTERN, (match) => {
    const [, nodeId, notation] = execPattern(DICE_PATTERN, match) ?? [];
    const roll = context.diceRolls.find(
      (item) => item.nodeId.toLowerCase() === nodeId?.toLowerCase(),
    );
    if (!roll) return `骰子（${notation}，未结算）`;
    return `骰子（${roll.notation} = ${roll.total}，结果：${roll.results.join('、')}）`;
  });
  rendered = replaceVisible(rendered, IMAGE_PATTERN, (match) => {
    const image = execPattern(IMAGE_PATTERN, match);
    if (!image) return match;
    const [, alt, url, title] = image;
    const stickerAssetId = title?.startsWith('wenyousite-sticker:v1:')
      ? title.slice('wenyousite-sticker:v1:'.length)
      : null;
    if (stickerAssetId) return alt || '表情';
    const reference = `image:${url}`;
    const asset = context.assets.get(reference);
    if (asset) return `![${alt || '图片'}](${asset.path})`;
    if (context.options.includeSourceLinks) return `![${alt}](${url})`;
    const placeholder = alt ? `图片：${alt}` : '图片';
    return `[${placeholder}]`;
  });
  rendered = replaceVisible(rendered, ALIGNMENT_PATTERN, () => {
    context.warnings.add('已移除正文中的段落对齐协议标记。');
    return '';
  });
  return rendered;
}

function formatReferences(content: string, includeSourceLinks: boolean, webUrl: string): string {
  if (!includeSourceLinks) return formatInternalReferencePreview(content, { redactInvites: true });
  const rendered = content.replace(
    MARKDOWN_INTERNAL_LINK_PATTERN,
    (match, rawLabel: string, href: string) => {
      const reference = parseInternalReference(href);
      if (!reference) return match;
      const label =
        decodeInternalReferenceLabel(rawLabel).trim() || INTERNAL_REFERENCE_DEFAULT_LABEL;
      if (reference.kind === 'INVITE') return INTERNAL_REFERENCE_INVITE_PREVIEW_LABEL;
      const escapedLabel = label
        .replace(/\\/gu, '\\\\')
        .replace(/\[/gu, '\\[')
        .replace(/\]/gu, '\\]');
      return `[${escapedLabel}](${new URL(reference.href, webUrl).toString()})`;
    },
  );
  return rendered.replace(INVITE_LINK_PATTERN, INTERNAL_REFERENCE_INVITE_PREVIEW_LABEL);
}

function replaceVisible(
  content: string,
  pattern: RegExp,
  replace: (match: string) => string,
): string {
  pattern.lastIndex = 0;
  const visible = maskMarkdownCode(content);
  let result = '';
  let cursor = 0;
  for (const match of visible.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (isEscaped(content, index)) continue;
    result += content.slice(cursor, index) + replace(content.slice(index, index + match[0].length));
    cursor = index + match[0].length;
  }
  pattern.lastIndex = 0;
  return result + content.slice(cursor);
}

function execPattern(pattern: RegExp, value: string) {
  pattern.lastIndex = 0;
  const result = pattern.exec(value);
  pattern.lastIndex = 0;
  return result;
}

function maskMarkdownCode(content: string): string {
  const chars = content.split('');
  const mask = (start: number, end: number) => {
    for (let index = start; index < end; index++) if (chars[index] !== '\n') chars[index] = ' ';
  };
  for (const match of content.matchAll(
    /^(?: {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^(?: {0,3})\1\s*$/gmu,
  )) {
    mask(match.index ?? 0, (match.index ?? 0) + match[0].length);
  }
  const fenced = chars.join('');
  for (const match of fenced.matchAll(/(`+)(?!`)([^\n]*?)\1(?!`)/gu)) {
    mask(match.index ?? 0, (match.index ?? 0) + match[0].length);
  }
  return chars.join('');
}

function isEscaped(content: string, index: number): boolean {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && content[cursor] === '\\'; cursor--) slashes++;
  return slashes % 2 === 1;
}

export function renderExportPlainText(markdown: string): string {
  let marker = '\uE091';
  while (markdown.includes(marker)) marker += '\uE091';
  const literals: string[] = [];
  // 去除样式会安全转义字面标点；先保护它们，再沿用档案原有的结构清理。
  const projected = stripTextStyles(markdown).replace(/&#(\d+);/gu, (entity, digits: string) => {
    const point = Number(digits);
    if (point < 1 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return entity;
    literals.push(String.fromCodePoint(point)); return `${marker}${literals.length - 1}END`;
  }).replace(/\\([!-/:-@[-`{-~])/gu, (_match, literal: string) => {
    literals.push(literal);
    return `${marker}${literals.length - 1}END`;
  });
  let text = projected
    .replace(/^\s*\[wenyousite-align-v\d+-[a-z][a-z-]*\]: #[\t ]*$/gmu, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, '[图片]')
    .replace(/<br\s*\/?>(?=\s*$)/gimu, '\n')
    .replace(/(^|\n)```[\s\S]*?```(?=\n|$)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/[*_~`>#]/gu, '')
    .replace(/^\s*[-+]\s+/gmu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
  literals.forEach((literal, index) => { text = text.replace(`${marker}${index}END`, literal); });
  return text;
}

function displayName(user: { username: string; deletedAt: Date | null; rpIdentity?: { nickname: string } | null }): string {
  return user.deletedAt ? DEACTIVATED_USER_NAME : user.rpIdentity?.nickname ?? user.username;
}

function postHeading(
  threadId: string,
  post: ExportPost,
  options: ThreadExportOptions,
  webUrl: string,
  headingLevel = 3,
): string {
  const parts: string[] = [];
  if (
    post.kind === 'FLOOR' &&
    !post.parentPostId &&
    options.includeFloorNumbers &&
    post.floorNumber != null
  ) {
    parts.push(`第${post.floorNumber}楼`);
  } else if (post.kind === 'FLOOR' && post.parentPostId) {
    parts.push('回复');
  } else if (post.kind === 'FLOOR') {
    parts.push('楼层');
  } else {
    parts.push('正文');
  }
  if (options.includeAuthors) parts.push(displayName(post.author));
  if (options.includeTimestamps) parts.push(formatExportTime(post.createdAt));
  if (options.includeReplyTargets && post.replyToPost) {
    parts.push(`回复 @${displayName(post.replyToPost.author)}`);
  }
  if (options.includeSourceLinks) {
    parts.push(`[来源](${new URL(`/threads/${threadId}?post=${post.id}`, webUrl).toString()})`);
  }
  return `${'#'.repeat(headingLevel)} ${parts.join(' · ')}`;
}

function buildMarkdown(
  thread: ExportThread,
  rendered: ReadonlyMap<string, RenderedPost>,
  options: ThreadExportOptions,
  webUrl: string,
): string {
  const lines = [`# ${thread.title?.trim() || '未命名主题帖'}`, ''];
  lines.push(`- 导出范围：已发布主题帖的可见正文、楼层和回复`);
  if (options.includeAuthors) lines.push(`- 楼主：${displayName(thread.owner)}`);
  if (thread.categoryDefinition?.name) lines.push(`- 分类：${thread.categoryDefinition.name}`);
  const tags = thread.topicTags.map(({ tag }) => tag.name);
  if (tags.length > 0) lines.push(`- 标签：${tags.join('、')}`);
  if (options.includeTimestamps) {
    lines.push(`- 创建时间：${formatExportTime(thread.createdAt)}`);
    if (thread.publishedAt) lines.push(`- 发布时间：${formatExportTime(thread.publishedAt)}`);
  }
  if (options.includeSourceLinks) {
    lines.push(`- 主题来源：[打开主题帖](${new URL(`/threads/${thread.id}`, webUrl).toString()})`);
  }
  lines.push('');

  for (const subthread of thread.subthreads) {
    lines.push(`## ${subthread.title}`, '');
    const posts = subthread.posts;
    const body = posts.find((post) => post.kind === 'BODY');
    if (body) {
      const item = rendered.get(body.id);
      if (item) lines.push(postHeading(thread.id, body, options, webUrl), '', item.markdown, '');
    }
    const floors = posts
      .filter((post) => post.kind === 'FLOOR' && !post.parentPostId)
      .sort(
        (left, right) =>
          (left.floorNumber ?? Number.MAX_SAFE_INTEGER) -
          (right.floorNumber ?? Number.MAX_SAFE_INTEGER),
      );
    const replies = new Map<string | null, ExportPost[]>();
    for (const post of posts) {
      if (post.kind !== 'FLOOR' || !post.parentPostId) continue;
      const children = replies.get(post.parentPostId) ?? [];
      children.push(post);
      replies.set(post.parentPostId, children);
    }
    for (const floor of floors) {
      const item = rendered.get(floor.id);
      if (!item) continue;
      lines.push(postHeading(thread.id, floor, options, webUrl), '', item.markdown, '');
      const appendReplies = (parentId: string, headingLevel: number) => {
        const children = (replies.get(parentId) ?? []).sort(
          (left, right) =>
            left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id),
        );
        for (const reply of children) {
          const replyItem = rendered.get(reply.id);
          if (!replyItem) continue;
          lines.push(
            postHeading(thread.id, reply, options, webUrl, headingLevel),
            '',
            replyItem.markdown,
            '',
          );
          appendReplies(reply.id, Math.min(6, headingLevel + 1));
        }
      };
      appendReplies(floor.id, 4);
    }
  }
  return `${lines.join('\n').trim()}\n`;
}

@Injectable()
export class ThreadExportService {
  // ponytail: 单进程导出并发为 1；多 API 实例时再改为共享租约。
  private exporting = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly threadAccess: ThreadAccessService,
    private readonly storage: ObjectStorageService,
    private readonly stickers: StickerContentService,
    private readonly config: ConfigService,
    private readonly identities: IdentityProjectionService,
  ) {}

  async createArchive(threadId: string, userId: string, input: ThreadExportDto, markdownContractVersion?: number, textColorVersion?: number, textFontVersion?: number) {
    await this.threadAccess.assertAccessible(threadId, userId);
    await this.threadAccess.assertCanManage(threadId, userId);
    if (input.format === ThreadExportFormat.HTML) throw new ServiceUnavailableException('HTML 导出实现尚未启用');
    if (this.exporting) throw new HttpException('已有档案正在导出，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
    this.exporting = true;
    try {
      const result = await this.prepareArchive(threadId, input, userId, markdownContractVersion, textColorVersion, textFontVersion);
      const release = () => { this.exporting = false; };
      result.stream.once('end', release).once('close', release).once('error', release);
      return result;
    } catch (error) {
      this.exporting = false;
      throw error;
    }
  }

  private async prepareArchive(threadId: string, input: ThreadExportDto, userId: string, markdownContractVersion?: number, textColorVersion?: number, textFontVersion?: number) {
    const thread = await this.prisma.$transaction(async (tx) => {
      const [size] = await tx.$queryRaw<Array<{ posts: bigint; bytes: bigint }>>(Prisma.sql`
        SELECT count(*) AS posts, COALESCE(sum(octet_length(p.content)), 0)::bigint AS bytes
        FROM posts p JOIN subthreads s ON s.id = p.subthread_id
        LEFT JOIN posts parent ON parent.id = p.parent_post_id
        WHERE p.thread_id = ${threadId} AND p.deleted_at IS NULL AND s.deleted_at IS NULL
          AND (p.parent_post_id IS NULL OR parent.deleted_at IS NULL)
          ${unblockedUserSql(userId, Prisma.sql`p.author_id`)}
          ${unblockedUserSql(userId, Prisma.sql`parent.author_id`)}
      `);
      if (size.posts > EXPORT_POST_LIMIT || size.bytes > EXPORT_TEXT_BYTES) {
        throw new PayloadTooLargeException('档案超过 10000 条内容或 16 MiB 正文上限');
      }
      return tx.thread.findUnique({
        where: { id: threadId, published: true, deletedAt: null, ...visibleThreadOwnerWhere(userId) }, include: exportThreadInclude(userId),
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    if (!thread) throw notFound(ErrorCode.THREAD_NOT_FOUND, '仅可导出已发布主题帖');

    await this.identities.project(thread, { viewerId: userId, markdownContractVersion });
    projectTextFonts(thread, textFontVersion);
    projectTextColors(thread, textColorVersion);
    const sources = markdownContractVersion === 6 ? JSON.stringify({
      markdownContractVersion: 6, threadId,
      warning: '此清单保存原始源码与插入快照，即使帖内身份关闭仍包含历史称呼；普通 md/txt 为安全显示副本，不能替代此源回写。',
      posts: thread.subthreads.flatMap(subthread => subthread.posts.map(post => ({
        postId: post.id, content: post.content,
        mentionIdentities: (post as ExportPost & { mentionIdentities?: unknown }).mentionIdentities ?? [],
      }))),
    }, null, 2) : undefined;
    const options = normalizeOptions(input);
    const warnings = new Set<string>();
    const assets = await this.prepareAssets(thread, options, warnings);
    const webUrl = this.config.get<string>('app.webUrl') || 'https://wenyou.site';
    const rendered = new Map<string, RenderedPost>();
    for (const subthread of thread.subthreads) {
      for (const post of subthread.posts) {
        if (post.kind !== 'BODY' && post.kind !== 'FLOOR') continue;
        rendered.set(post.id, {
          post,
          markdown: renderExportContent(exportMentionContent(post), {
            options,
            assets,
            warnings,
            webUrl,
            diceRolls: post.diceRolls,
          }),
        });
      }
    }
    const markdown = buildMarkdown(thread, rendered, options, webUrl);
    const text = renderExportPlainText(markdown);
    const filenameStem = getExportFilenameStem(thread.title);
    const stream = this.startArchive(
      markdown,
      text,
      assets,
      warnings,
      options.format,
      filenameStem,
      sources,
    );
    return {
      stream,
      filename: `${filenameStem}.zip`,
    };
  }

  private async prepareAssets(
    thread: ExportThread,
    options: ThreadExportOptions,
    warnings: Set<string>,
  ) {
    const assets = new Map<string, PreparedAsset>();
    if (!options.includeMedia) return assets;

    const tokens = new Map<string, MarkdownImageToken>();
    const mediaByUrl = new Map<
      string,
      { url: string; key: string; contentType: string | null; status: string }
    >();
    for (const subthread of thread.subthreads) {
      for (const post of subthread.posts) {
        for (const attachment of post.mediaAttachments)
          mediaByUrl.set(attachment.media.url, attachment.media);
        try {
          for (const token of this.stickers.extract(post.content)) {
            if (!token.stickerAssetId) tokens.set(`image:${token.url}`, token);
          }
        } catch {
          warnings.add('部分表情标记无法解析，已按普通图片占位处理。');
        }
      }
    }

    let assetIndex = 0;
    let mediaBytes = 0;
    for (const [reference, token] of tokens) {
      const record = mediaByUrl.get(token.url);
      if (!record || record.status !== 'COMPLETED') {
        warnings.add(`图片未找到可打包的站内文件：${token.url}`);
        continue;
      }
      let buffer: Buffer;
      try {
        buffer = await this.storage.download(record.key, this.storage.bucket, EXPORT_MEDIA_BYTES - mediaBytes);
      } catch (error) {
        if (error instanceof RangeError && error.message === 'OBJECT_DOWNLOAD_LIMIT_EXCEEDED') {
          throw new BusinessException(ErrorCode.THREAD_EXPORT_MEDIA_LIMIT, '档案图片超过 64 MiB 上限，可不含图片重试', HttpStatus.PAYLOAD_TOO_LARGE);
        }
        warnings.add(`图片下载失败，已保留文字占位：${token.url}`);
        continue;
      }
      mediaBytes += buffer.length;
      if (mediaBytes > EXPORT_MEDIA_BYTES) {
        throw new BusinessException(ErrorCode.THREAD_EXPORT_MEDIA_LIMIT, '档案图片超过 64 MiB 上限，可不含图片重试', HttpStatus.PAYLOAD_TOO_LARGE);
      }
      assetIndex++;
      assets.set(reference, {
        path: `media/${String(assetIndex).padStart(3, '0')}-image${getExportMediaExtension(record.contentType)}`,
        buffer,
      });
    }
    return assets;
  }

  private startArchive(
    markdown: string,
    text: string,
    assets: ReadonlyMap<string, PreparedAsset>,
    warnings: ReadonlySet<string>,
    format: ThreadExportFormat,
    filenameStem: string,
    sources?: string,
  ) {
    const archive = (archiver as unknown as (format: string) => Archiver)('zip');
    const stream = new PassThrough();
    archive.on('error', (error) => stream.destroy(error));
    stream.once('close', () => archive.abort());
    archive.pipe(stream);
    void (async () => {
      if (format === ThreadExportFormat.MARKDOWN || format === ThreadExportFormat.BOTH)
        archive.append(Buffer.from(markdown, 'utf8'), { name: `${filenameStem}.md` });
      if (format === ThreadExportFormat.TXT || format === ThreadExportFormat.BOTH)
        archive.append(Buffer.from(text, 'utf8'), { name: `${filenameStem}.txt` });
      if (sources) archive.append(Buffer.from(sources, 'utf8'), { name: 'identity-sources.json' });
      for (const asset of assets.values()) archive.append(asset.buffer, { name: asset.path });
      if (warnings.size > 0)
        archive.append(
          Buffer.from([...warnings].map((warning) => `- ${warning}`).join('\n') + '\n', 'utf8'),
          { name: 'export-notes.txt' },
        );
      await archive.finalize();
    })().catch((error: unknown) =>
      stream.destroy(error instanceof Error ? error : new Error('主题档案压缩失败')),
    );
    return stream;
  }
}

function normalizeOptions(input: ThreadExportDto): ThreadExportOptions {
  return {
    format: input.format ?? ThreadExportFormat.BOTH,
    includeAuthors: input.includeAuthors !== false,
    includeTimestamps: input.includeTimestamps !== false,
    includeFloorNumbers: input.includeFloorNumbers !== false,
    includeReplyTargets: input.includeReplyTargets !== false,
    includeSourceLinks: input.includeSourceLinks === true,
    includeMedia: input.includeMedia !== false,
  };
}

function exportMentionContent(post: ExportPost): string {
  const mapped = post as ExportPost & { mentionIdentities?: { userId: string; label: string; displayName: string; sourceHref?: string }[] };
  let content = post.content;
  for (const entry of mapped.mentionIdentities ?? []) {
    const source = `[@${entry.label}](${entry.sourceHref ?? `/users/${entry.userId}`})`;
    content = replaceVisible(content, new RegExp(source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), () => `[@${entry.displayName}](/users/${entry.userId})`);
  }
  return content;
}
