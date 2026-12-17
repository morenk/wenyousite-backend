import type {
  ExportThread,
  ExportPost,
  RenderedPost,
  ThreadExportOptions,
} from './thread-export.service';
import { DEACTIVATED_USER_NAME } from '../common/user-summary';
import { escapeExportHtml, redactExportInvites } from './thread-export-renderer';

const EXPORT_FILENAME_FALLBACK = '未命名主题帖';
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

function displayName(user: {
  username: string;
  deletedAt: Date | null;
  rpIdentity?: { nickname: string } | null;
}): string {
  return user.deletedAt ? DEACTIVATED_USER_NAME : (user.rpIdentity?.nickname ?? user.username);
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

export function buildMarkdown(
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

export function buildReadableArchive(
  thread: ExportThread,
  rendered: ReadonlyMap<string, RenderedPost>,
  options: ThreadExportOptions,
  webUrl: string,
  html: boolean,
): string {
  const safe = (value: string) =>
    html ? escapeExportHtml(redactExportInvites(value)) : redactExportInvites(value);
  const title = thread.title?.trim() || EXPORT_FILENAME_FALLBACK;
  const metadata = ['导出范围：已发布帖子中可见的正文、楼层与回复'];
  if (options.includeAuthors) metadata.push(`楼主：${displayName(thread.owner)}`);
  if (thread.categoryDefinition?.name) metadata.push(`分类：${thread.categoryDefinition.name}`);
  if (thread.topicTags.length)
    metadata.push(`标签：${thread.topicTags.map(({ tag }) => tag.name).join('、')}`);
  if (options.includeTimestamps) {
    metadata.push(`创建时间：${formatExportTime(thread.createdAt)}`);
    if (thread.publishedAt) metadata.push(`发布时间：${formatExportTime(thread.publishedAt)}`);
  }
  if (options.includeSourceLinks)
    metadata.push(`主题来源：${new URL(`/threads/${thread.id}`, webUrl).toString()}`);
  const output = html
    ? [
        `<header><h1>${safe(title)}</h1><div class="metadata">${metadata.map(safe).join('<br>')}</div></header>`,
      ]
    : [title, '════════════════════════════════', ...metadata, ''];
  for (const subthread of thread.subthreads) {
    output.push(
      html
        ? `<section class="subthread"><h2>${safe(subthread.title)}</h2>`
        : `【分区：${subthread.title}】\n────────────────────────────────`,
    );
    const posts = subthread.posts;
    const byId = new Map(posts.map((post) => [post.id, post]));
    const children = new Map<string, ExportPost[]>();
    for (const post of posts) {
      if (!post.parentPostId) continue;
      const siblings = children.get(post.parentPostId) ?? [];
      siblings.push(post);
      children.set(post.parentPostId, siblings);
    }
    const roots = posts
      .filter((post) => post.kind === 'BODY' || (post.kind === 'FLOOR' && !post.parentPostId))
      .sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === 'BODY' ? -1 : 1;
        return (left.floorNumber ?? 0) - (right.floorNumber ?? 0);
      });
    const stack = roots.toReversed().map((post) => ({ post, depth: 0 }));
    const visited = new Set<string>();
    while (stack.length) {
      const { post, depth } = stack.pop()!;
      if (visited.has(post.id)) continue;
      visited.add(post.id);
      const item = rendered.get(post.id);
      if (!item) continue;
      const heading =
        post.kind === 'BODY'
          ? '正文'
          : post.parentPostId
            ? '回复'
            : options.includeFloorNumbers && post.floorNumber != null
              ? `第${post.floorNumber}楼`
              : '楼层';
      const parts = [heading];
      if (options.includeAuthors) parts.push(displayName(post.author));
      if (options.includeTimestamps) parts.push(formatExportTime(post.createdAt));
      if (options.includeReplyTargets) {
        const target =
          post.replyToPost ?? (post.parentPostId ? byId.get(post.parentPostId) : undefined);
        if (target) {
          const targetPost = byId.get(target.id);
          const number =
            options.includeFloorNumbers && targetPost?.floorNumber != null
              ? `（第${targetPost.floorNumber}楼）`
              : '';
          parts.push(
            `回复${options.includeAuthors ? ` @${displayName(target.author)}` : ''}${number}`,
          );
        }
      }
      if (options.includeSourceLinks)
        parts.push(`来源：${new URL(`/threads/${thread.id}?post=${post.id}`, webUrl).toString()}`);
      output.push(
        html
          ? `<article class="post${depth ? ' reply' : ''}"><h3 class="post-heading">${safe(parts.join(' · '))}</h3><div class="content">${item.html}</div></article>`
          : `【${safe(parts.join(' · '))}】\n\n${item.text}\n`,
      );
      for (const reply of (children.get(post.id) ?? []).toReversed())
        stack.push({ post: reply, depth: depth + 1 });
    }
    if (html) output.push('</section>');
  }
  return redactExportInvites(output.join('\n') + '\n');
}
