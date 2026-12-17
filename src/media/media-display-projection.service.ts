import { AudioProjectionService } from './audio-projection.service';
import { STICKER_MARKER_PREFIX } from '../stickers/sticker.constants';
import { extractStickerTokens } from '../stickers/sticker-content.service';
import { Injectable } from '@nestjs/common';
import type { Media, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { extractMarkdownImageUrls } from '../common/markdown-cover-images';
import { readMediaDisplay } from './media-display';

type RecordValue = Record<string, unknown>;
type Target = { node: RecordValue; field: 'display' | 'avatarDisplay'; url: string; mediaId?: string; userId?: string; threadId?: string };
type Body = { node: RecordValue; id: string; draft: boolean; urls: string[]; stickerIds: Map<string, string> };
const MAX_NODES = 10_000;
const MAX_URLS = 2_000;
const BATCH_SIZE = 200;

function record(value: unknown): value is RecordValue {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date));
}

/** 只读取本批 URL 需要核验的绑定；不能把绑定条件提前到主查询，否则会掩盖同 URL 冲突。 */
function displaySelect(targets: Target[], bodies: Body[]) {
  const avatar = targets.some((item) => item.field === 'avatarDisplay');
  const profile = targets.some((item) => item.field === 'display' && item.userId);
  const threadIds = [...new Set(targets.flatMap((item) => item.threadId ? [item.threadId] : []))];
  const postIds = [...new Set(bodies.filter((body) => !body.draft).map((body) => body.id))];
  const draftIds = [...new Set(bodies.filter((body) => body.draft).map((body) => body.id))];
  return {
    id: true, url: true, purpose: true, displayAsset: true,
    avatarUser: avatar && { select: { id: true } },
    profileCoverUser: profile && { select: { id: true } },
    profileCoverMobileUser: profile && { select: { id: true } },
    postAttachments: (postIds.length > 0 || threadIds.length > 0) && {
      where: { post: { deletedAt: null, OR: [{ id: { in: postIds } }, { threadId: { in: threadIds } }] } },
      select: { postId: true, post: threadIds.length > 0 && { select: { threadId: true } } },
    },
    draftAttachments: draftIds.length > 0 && {
      where: { draftId: { in: draftIds } }, select: { draftId: true },
    },
  } satisfies Prisma.MediaSelect;
}

// 条件 select 在无关的批次里会省略关联，缺少绑定时一律不授权。
type DisplayRow = Pick<Media, 'id' | 'url' | 'purpose' | 'displayAsset'> & {
  avatarUser?: { id: string } | null;
  profileCoverUser?: { id: string } | null;
  profileCoverMobileUser?: { id: string } | null;
  postAttachments?: Array<{ postId: string; post?: { threadId: string } }>;
  draftAttachments?: Array<{ draftId: string }>;
};

/** 只增强已经通过领域权限过滤的返回对象；正文必须另有对应引用账本，不接受请求中的任意 URL。 */
@Injectable()
export class MediaDisplayProjectionService {
  constructor(private readonly prisma: PrismaService, private readonly audio?: AudioProjectionService) {}

  async project<T>(value: T): Promise<T> {
    await this.audio?.project(value);
    const targets: Target[] = [];
    const bodies: Body[] = [];
    let count = 0;
    const visit = (node: unknown, field = '', parent?: RecordValue, owner?: string) => {
      if (++count > MAX_NODES) return;
      if (Array.isArray(node)) { for (const item of node) visit(item, field, parent, owner); return; }
      if (!record(node)) return;
      const userId = typeof node.id === 'string' && typeof node.username === 'string' ? node.id : owner;
      if (typeof node.avatar === 'string' && userId && !node.deletedAt && !node.isDeactivated) {
        node.avatarDisplay = null;
        targets.push({ node, field: 'avatarDisplay', url: node.avatar, userId });
      }
      if (typeof node.url === 'string') {
        if (typeof node.id === 'string' && ('contentType' in node || field === 'asset' || field === 'sticker')) {
          node.display = null;
          targets.push({ node, field: 'display', url: node.url, mediaId: node.id });
        } else if (field === 'coverMedia' && typeof parent?.id === 'string') {
          node.display = null;
          targets.push({ node, field: 'display', url: node.url, threadId: parent.id });
        } else if ((field === 'profileCover' || field === 'mobile') && userId) {
          node.display = null;
          targets.push({ node, field: 'display', url: node.url, userId });
        }
      }
      if (typeof node.content === 'string' && typeof node.id === 'string' && !node.deletedAt &&
        (typeof node.threadId === 'string' || node.kind === 'BODY' || node.kind === 'FLOOR' || field === 'bodyPost' || typeof node.slot === 'number')) {
        node.mediaDisplays = [];
        // 巨大正文只影响增强，不放大数据库 IN 查询；原正文和权限语义保持。
        if (node.content.length <= 1_000_000 && node.content.includes('![')) {
          const urls = extractMarkdownImageUrls(node.content).slice(0, MAX_URLS);
          if (urls.length) {
            const stickerIds = new Map<string, string>();
            if (node.content.includes(STICKER_MARKER_PREFIX)) {
              try {
                for (const token of extractStickerTokens(node.content)) {
                  if (token.stickerAssetId) stickerIds.set(token.url, token.stickerAssetId);
                }
              } catch { /* 历史无效表情标记不能触发资产查询扩权。 */ }
            }
            bodies.push({ node, id: node.id, draft: typeof node.slot === 'number', stickerIds, urls });
          }
        }
      }
      for (const [key, child] of Object.entries(node)) {
        if (['display', 'avatarDisplay', 'mediaDisplays', 'displayAsset', 'rpIdentity', 'mentionIdentities'].includes(key)) continue;
        visit(child, key, node, userId);
      }
    };
    visit(value);
    // 先结构化目标、后正文，与既有 URL 预算的优先级一致。
    const requested = new Set<string>();
    for (const target of targets) {
      if (requested.size >= MAX_URLS) break;
      requested.add(target.url);
    }
    for (const body of bodies) {
      if (requested.size >= MAX_URLS) break;
      for (const url of body.urls) {
        requested.add(url);
        if (requested.size >= MAX_URLS) break;
      }
    }
    if (!requested.size) return value;
    const urls = [...requested];
    const byUrl = new Map<string, DisplayRow | null>();
    const stickers = new Map<string, { id: string; displayAsset: unknown } | null>();
    for (let offset = 0; offset < urls.length; offset += BATCH_SIZE) {
      const batch = urls.slice(offset, offset + BATCH_SIZE);
      const keys = new Set(batch);
      const batchTargets = targets.filter((target) => keys.has(target.url));
      const batchBodies = bodies.filter((body) => body.urls.some((url) => keys.has(url)));
      const rows = await this.prisma.media.findMany({
        where: { url: { in: batch }, status: 'COMPLETED', deletionClaimedAt: null },
        select: displaySelect(batchTargets, batchBodies),
      });
      // null 表示存在冲突；仅完全没有存活媒体时允许表情兜底。
      for (const row of rows) byUrl.set(row.url, byUrl.has(row.url) ? null : row);

      const candidates = new Set(batchTargets.flatMap((item) => item.mediaId ? [item.url] : []));
      for (const body of batchBodies) {
        for (const url of body.stickerIds.keys()) if (keys.has(url)) candidates.add(url);
      }
      const fallback = [...candidates].filter((url) => !byUrl.has(url));
      if (!fallback.length) continue;
      const assets = await this.prisma.stickerAsset.findMany({
        where: { url: { in: fallback } }, select: { id: true, url: true, displayAsset: true },
      });
      for (const item of assets) stickers.set(item.url, stickers.has(item.url) ? null : item);
    }
    for (const target of targets) {
      const row = byUrl.get(target.url);
      if (row) {
        const allowed = target.mediaId === row.id ||
          (target.field === 'avatarDisplay' && target.userId === row.avatarUser?.id) ||
          (target.field === 'display' && Boolean(target.userId) &&
            [row.profileCoverUser?.id, row.profileCoverMobileUser?.id].includes(target.userId)) ||
          (Boolean(target.threadId) && ['RICH_CONTENT', 'LEGACY'].includes(row.purpose) &&
            row.postAttachments?.some((item) => item.post?.threadId === target.threadId));
        if (allowed) {
          const display = readMediaDisplay(row.displayAsset);
          target.node[target.field] = display;
          if (target.threadId && display) target.node.animated = display.animated;
        }
      }
      const asset = stickers.get(target.url);
      if (row === undefined && asset && asset.id === target.mediaId) {
        target.node[target.field] = readMediaDisplay(asset.displayAsset);
      }
    }
    for (const body of bodies) {
      body.node.mediaDisplays = body.urls.flatMap((sourceUrl) => {
        const row = byUrl.get(sourceUrl);
        if (!row) {
          const asset = stickers.get(sourceUrl);
          return row === undefined && asset && body.stickerIds.get(sourceUrl) === asset.id
            ? [{ sourceUrl, display: readMediaDisplay(asset.displayAsset) }] : [];
        }
        if (!['RICH_CONTENT', 'LEGACY'].includes(row.purpose)) return [];
        const referenced = body.draft ? row.draftAttachments?.some((item) => item.draftId === body.id)
          : row.postAttachments?.some((item) => item.postId === body.id);
        return referenced ? [{ sourceUrl, display: readMediaDisplay(row.displayAsset) }] : [];
      });
    }
    return value;
  }
}
