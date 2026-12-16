import { stripTextStyles } from './text-colors';
/** Markdown 安全截断：保证不在标记内部截断，尽量在句子或段落边界处 */
import removeMd from 'remove-markdown';
import { parseMentionSources } from './role-mentions';
import { protectPreviewCode } from './markdown-preview-code';
import { stripMarkdownAlignmentMetadata } from './markdown-block-boundaries';
import { stripVisibleMarkdownImages } from './markdown-cover-images';
import { formatInternalReferencePreview } from './internal-reference';
import { decodeEntities } from './utils/decode-html-entities';

/** Milkdown 会转义、且 remove-markdown 会误判为语法的 ASCII 标点集合（与 unsafe.js 转义范围一致） */
const ESCAPE_CHARS = [...`!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`];
/** 转义标点 → 私有区占位符（0xE000 起逐个映射），remove-markdown 不会处理这些字符 */
const ESCAPE_MAP = new Map(ESCAPE_CHARS.map((c, i) => [c, String.fromCharCode(0xe000 + i)]));
/** 字面 < 占位符（0xE040，避开转义标点占位区间） */
const LT_PLACEHOLDER = '\uE040';
/** 全部私有区占位符 */
const PLACEHOLDER_RE = /[\uE000-\uE040]/g;

/** 清理后把占位符还原为原字符 */
function restorePlaceholders(s: string): string {
  return s.replace(PLACEHOLDER_RE, (ph) => {
    if (ph === LT_PLACEHOLDER) return '<';
    const idx = ph.charCodeAt(0) - 0xe000;
    return idx >= 0 && idx < ESCAPE_CHARS.length ? ESCAPE_CHARS[idx] : ph;
  });
}

function markdownToPlainText(md: string, omitImages = false, decode = false): string {
  if (!md) return '';
  md = stripTextStyles(md);

  // 规范提及的昵称是原子文字，内含反引号/星号/实体样式字符时也不能按格式清理。
  const mentions = parseMentionSources(md);
  let mentionMarker = '\uE080';
  while (md.includes(mentionMarker)) mentionMarker += '\uE080';
  let mentionSource = md;
  for (let index = mentions.length - 1; index >= 0; index--) {
    const token = mentions[index];
    mentionSource = mentionSource.slice(0, token.start) + `${mentionMarker}${index}END` + mentionSource.slice(token.end);
  }
  // Markdown v4 对齐引用定义是块元数据，不得泄漏到通知、搜索摘要或列表卡片。
  const code = protectPreviewCode(stripMarkdownAlignmentMetadata(mentionSource));
  const withoutAlignmentMarkers = code.source;
  // 必须先在原文上判定对齐；提前移除图片会制造孤立标记或让非法图文混排变成合法段落。
  const previewContent = omitImages
    ? stripVisibleMarkdownImages(withoutAlignmentMarkers)
    : withoutAlignmentMarkers;
  // Milkdown 空段落协议标记只在摘要中作为段落分隔，不把标签本身泄漏到通知/列表文案。
  const withoutEmptyParagraphMarkers = previewContent.replace(/^ {0,3}<br\s*\/?>[\t ]*$/gimu, '\n');
  // 图片只以统一占位进入摘要，避免 Milkdown 的比例 alt（如 1.00）泄漏为正文。
  const withImagePlaceholders = withoutEmptyParagraphMarkers.replace(
    /!\[[^\]]*\]\([^)]*\)/g,
    '[图片]',
  );
  const withInternalReferenceLabels = formatInternalReferencePreview(withImagePlaceholders);
  // Milkdown 会把字面 < > * _ ` ~ 等转义为 \< \> \* ...。清理前先替换为私有区占位符，
  // 让 remove-markdown 只清理真正的 Markdown 语法：
  // - 避免转义标点被强调/删除线/行内代码等正则误删后残留孤立反斜杠（如 a\*b\*c 变成 a\b\c）
  // - 避免字面 < ... > 跨行被当成 HTML 标签整段吞掉（回复只有 < 和 > 时预览变空）
  // - 真实 Markdown（**加粗**、# 标题、> 引用等）仍照常清理
  const protectedContent = withInternalReferenceLabels
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c) => ESCAPE_MAP.get(c) ?? c)
    // 合法元数据已移除；剩余同形源码不能再被 remove-markdown 当作引用定义吞掉。
    .replace(/\[wenyousite-align-[^\]\n]*\]:/g, (marker) => ESCAPE_MAP.get('[')! + marker.slice(1))
    .replace(/</g, LT_PLACEHOLDER);
  const plain = restorePlaceholders(removeMd(protectedContent)).replace(/\\\n/g, '\n').trim();
  // 只解码普通正文；代码中的实体和 Markdown 标点是用户字面内容。
  const restored = code.restore(plain, decode ? decodeEntities : undefined);
  return restored.replace(new RegExp(`${mentionMarker}(\\d+)END`, 'gu'), (_, index: string) => `@${mentions[Number(index)].label}`);
}

function truncatePlainText(plain: string, maxLen: number, minLen: number): string {
  if (plain.length <= maxLen) return plain;

  let cut = maxLen;

  // 优先在句末/换行处截断
  const chunk = plain.slice(0, cut + 20);
  const breakPoints = [
    chunk.lastIndexOf('\n'),
    chunk.lastIndexOf('。'),
    chunk.lastIndexOf('！'),
    chunk.lastIndexOf('？'),
  ].filter((p) => p >= minLen && p <= cut);

  if (breakPoints.length > 0) {
    cut = Math.max(...breakPoints) + 1; // +1 保留标点
  } else {
    // 不截断在单词中间（若英文/数字连写）
    while (cut > minLen && /\w/.test(plain[cut] || '')) cut--;
  }

  // 最终切点不能拆开 UTF-16 代理对，否则通知的 JSON 载荷无法入库。
  // 避开英文单词时若仍有空间，保留完整字符；达到上限则整体舍去。
  if ((plain.codePointAt(cut - 1) ?? 0) > 0xffff) {
    cut += cut < maxLen ? 1 : -1;
  }

  return plain.slice(0, cut).trimEnd() + '...';
}

/** 截取 Markdown 正文预览（50~100 字），避免在语法标记中间截断。 */
export function truncateMarkdown(md: string, maxLen = 100, minLen = 50): string {
  return truncatePlainText(markdownToPlainText(md), maxLen, minLen);
}

/**
 * 生成列表卡片使用的紧凑纯文本：实体按 Markdown 阅读语义解码一次，全部空白折叠为单个空格。
 */
export function truncateMarkdownToCompactPlainText(
  md: string,
  maxLen = 100,
  minLen = 50,
  options: { omitImages?: boolean } = {},
): string {
  const compact = markdownToPlainText(md, options.omitImages, true).replace(/\s+/gu, ' ').trim();
  return truncatePlainText(compact, maxLen, minLen);
}
