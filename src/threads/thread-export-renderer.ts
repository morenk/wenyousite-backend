import type Token from 'markdown-it/lib/token.mjs';
import { analyzeMarkdownBlockBoundaries } from '../common/markdown-block-boundaries';
import { parseTextStyles } from '../common/text-colors';
import { isMentionEscaped, maskMentionCode } from '../common/role-mentions';
import {
  formatInternalReferencePreview,
  parseInternalReference,
} from '../common/internal-reference';
import type { PreparedAsset, RenderContext } from './thread-export.service';

export interface ExportFont {
  family: string;
  css: string;
  assets: PreparedAsset[];
}

export function escapeExportHtml(value: string): string {
  return value.replace(
    /[&<>"']/gu,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

export function redactExportInvites(value: string): string {
  return value
    .replace(
      /\[((?:\\.|[^\]\\\r\n])*)\]\(\s*(?:https:\/\/(?:www\.)?wenyou\.site)?\/join\/(?:[A-Za-z0-9_-]|%[0-9a-f]{2})+(?:[?#][^)\s]*)?\s*\)/giu,
      '邀请传送门',
    )
    .replace(
      /(?:https:\/\/(?:www\.)?wenyou\.site)?\/join\/(?:[A-Za-z0-9_-]|%[0-9a-f]{2})+(?:[?#][^\s<>()\]}"']*)?/giu,
      '邀请传送门',
    );
}

function sourceForReading(source: string, context?: RenderContext): string {
  if (!context) return redactExportInvites(source);
  const visible = maskMentionCode(source);
  const rolls = new Map(context.diceRolls.map((roll) => [roll.nodeId.toLowerCase(), roll]));
  const pattern = /\[\[dice:v1:([0-9a-f-]{36}):([^\]\r\n]{1,32})\]\]/giu;
  let offset = 0;
  const parts: string[] = [];
  for (const match of visible.matchAll(pattern)) {
    if (isMentionEscaped(source, match.index!)) continue;
    const roll = rolls.get(match[1].toLowerCase());
    const text = roll
      ? `骰子（${roll.notation} = ${roll.total}，结果：${roll.results.join('、')}）`
      : `骰子（${match[2]}，未结算）`;
    parts.push(source.slice(offset, match.index), text.replace(/[\\`*_[\]<>]/gu, '\\$&'));
    offset = match.index! + match[0].length;
  }
  parts.push(source.slice(offset));
  return redactExportInvites(parts.join(''));
}

function readableText(value: string, context?: RenderContext): string {
  return context && !context.options.includeSourceLinks
    ? formatInternalReferencePreview(value, { redactInvites: true })
    : redactExportInvites(value);
}

function safeHref(href: string, context?: RenderContext): string | undefined {
  if (redactExportInvites(href) !== href) return;
  if (!/^(?:https?:|mailto:|\/)/iu.test(href)) return;
  const internal = parseInternalReference(href);
  if (internal?.kind === 'INVITE') return;
  const relative = href.startsWith('/') && !href.startsWith('//');
  if ((internal || relative) && !context?.options.includeSourceLinks) return;
  try {
    const url = new URL(href, context?.webUrl ?? 'https://wenyou.site');
    if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password)
      return;
    return url.toString();
  } catch {
    return;
  }
}

function localAsset(asset?: PreparedAsset): asset is PreparedAsset {
  return !!asset && /^media\/[a-zA-Z0-9-]+\.(?:png|jpg|gif|webp|avif|mp3)$/u.test(asset.path);
}

function inlineText(
  tokens: Token[],
  context?: RenderContext,
  styles: ReadonlySet<string> = new Set(),
): string {
  let spanOpen = false;
  return tokens
    .map((token) => {
      if (token.type === 'text') return readableText(token.content, context);
      if (token.type === 'code_inline') return token.content;
      if (token.type === 'softbreak' || token.type === 'hardbreak') return '\n';
      if (token.type === 'image') {
        const label = token.content;
        if (token.attrGet('title')?.startsWith('wenyousite-sticker:v1:')) return label || '表情';
        return context ? `[图片${label ? `：${label}` : ''}]` : '[图片]';
      }
      if (token.type === 'html_inline') {
        if (/^<br\s*\/?>$/iu.test(token.content)) return '\n';
        if (styles.has(token.content)) {
          spanOpen = true;
          return '';
        }
        if (token.content === '</span>' && spanOpen) {
          spanOpen = false;
          return '';
        }
        return token.content;
      }
      return '';
    })
    .join('');
}

export function renderReadablePlainText(source: string, context?: RenderContext): string {
  const content = sourceForReading(source, context);
  const { tokens, boundaries } = analyzeMarkdownBlockBoundaries(content);
  const validMarkers = new Set(boundaries.map((boundary) => boundary.markerLine));
  const styles = new Set(
    parseTextStyles(content).map((style) => content.slice(style.start, style.contentStart)),
  );
  const output: string[] = [];
  const lists: Array<{ ordered: boolean; next: number }> = [];
  let quoteDepth = 0;
  let pendingPrefix = '';
  let previousEnd: number | undefined;
  const prefix = () => `${'> '.repeat(quoteDepth)}${'  '.repeat(Math.max(0, lists.length - 1))}`;
  for (const token of tokens) {
    if (token.level === 0 && token.map) {
      if (previousEnd !== undefined && token.map[0] > previousEnd) output.push('');
      previousEnd = token.map[1];
    }
    if (token.type === 'alignment_marker') {
      if (!validMarkers.has(token.map![0])) output.push(token.content);
    } else if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
      lists.push({
        ordered: token.type === 'ordered_list_open',
        next: Number(token.attrGet('start') ?? 1),
      });
    } else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') {
      lists.pop();
    } else if (token.type === 'list_item_open') {
      const list = lists.at(-1)!;
      pendingPrefix = list.ordered ? `${list.next++}. ` : '• ';
    } else if (token.type === 'blockquote_open') {
      quoteDepth++;
    } else if (token.type === 'blockquote_close') {
      quoteDepth--;
    } else if (token.type === 'inline') {
      const text = inlineText(token.children ?? [], context, styles);
      output.push(
        text
          .split('\n')
          .map(
            (line, index) =>
              prefix() + (index === 0 ? pendingPrefix : ' '.repeat(pendingPrefix.length)) + line,
          )
          .join('\n'),
      );
      pendingPrefix = '';
    } else if (token.type === 'fence' || token.type === 'code_block') {
      if (output.length && output.at(-1) !== '') output.push('');
      output.push(
        token.content
          .replace(/\n$/u, '')
          .split('\n')
          .map((line) => prefix() + line)
          .join('\n'),
      );
    } else if (token.type === 'hr') {
      output.push(token.meta?.emptyRow ? prefix() : `${prefix()}────────────────`);
    } else if (token.type === 'html_block') {
      output.push(token.content.replace(/\n$/u, ''));
    } else if (token.type === 'tr_close') {
      output.push('');
    }
  }
  return redactExportInvites(output.join('\n'));
}

export function renderExportHtmlContent(
  source: string,
  context: RenderContext,
  fonts: ReadonlyMap<string, ExportFont> = new Map(),
): string {
  const content = sourceForReading(source, context);
  const { tokens, boundaries } = analyzeMarkdownBlockBoundaries(content);
  const alignments = new Map(
    boundaries.map((boundary) => [boundary.startLine, boundary.alignment]),
  );
  const validMarkers = new Set(boundaries.map((boundary) => boundary.markerLine));
  const styles = new Map(
    parseTextStyles(content).map((style) => [
      content.slice(style.start, style.contentStart),
      style,
    ]),
  );
  const html = escapeExportHtml;
  const renderInline = (children: Token[]): string => {
    const output: string[] = [];
    const links: string[] = [];
    let spanOpen = false;
    for (const token of children) {
      if (token.type === 'text') output.push(html(readableText(token.content, context)));
      else if (token.type === 'code_inline') output.push(`<code>${html(token.content)}</code>`);
      else if (token.type === 'softbreak' || token.type === 'hardbreak') output.push('<br>');
      else if (['strong_open', 'em_open', 's_open'].includes(token.type))
        output.push(`<${token.tag}>`);
      else if (['strong_close', 'em_close', 's_close'].includes(token.type))
        output.push(`</${token.tag}>`);
      else if (token.type === 'link_open') {
        const href = token.attrGet('href') ?? '';
        const asset = context.assets.get(`audio:${href}`);
        const destination = localAsset(asset)
          ? asset.path
          : /\/media\/audio\//u.test(href)
            ? undefined
            : safeHref(href, context);
        const tag = destination ? 'a' : 'span';
        links.push(tag);
        output.push(
          `<${tag}${destination ? ` href="${html(destination)}" rel="noreferrer noopener"` : ''}>`,
        );
      } else if (token.type === 'link_close') output.push(`</${links.pop() ?? 'span'}>`);
      else if (token.type === 'image') {
        const label = token.content || '图片';
        if (token.attrGet('title')?.startsWith('wenyousite-sticker:v1:')) {
          output.push(`<span class="sticker">${html(token.content || '表情')}</span>`);
          continue;
        }
        const asset = context.assets.get(`image:${token.attrGet('src') ?? ''}`);
        output.push(
          localAsset(asset)
            ? `<img src="${html(asset.path)}" alt="${html(label)}" loading="lazy">`
            : `<span class="missing-media">[图片：${html(label)}]</span>`,
        );
      } else if (token.type === 'html_inline') {
        const style = styles.get(token.content);
        if (style && !spanOpen) {
          const font = style.fontId ? fonts.get(style.fontId) : undefined;
          const declarations = [
            style.color ? `color:${style.color}` : '',
            font ? `font-family:'${font.family}',sans-serif` : '',
          ]
            .filter(Boolean)
            .join(';');
          output.push(`<span${declarations ? ` style="${html(declarations)}"` : ''}>`);
          spanOpen = true;
        } else if (token.content === '</span>' && spanOpen) {
          output.push('</span>');
          spanOpen = false;
        } else if (/^<br\s*\/?>$/iu.test(token.content)) output.push('<br>');
        else output.push(html(token.content));
      }
    }
    if (spanOpen) output.push('</span>');
    return output.join('');
  };
  const output: string[] = [];
  const tags = new Set([
    'p',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'blockquote',
    'ul',
    'ol',
    'li',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ]);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type === 'inline') {
      const children = token.children ?? [];
      const href = children[0]?.type === 'link_open' ? children[0].attrGet('href') : null;
      const audio = href ? context.assets.get(`audio:${href}`) : undefined;
      const onlyLink =
        children.at(-1)?.type === 'link_close' &&
        children.filter((child) => child.type === 'link_open').length === 1;
      if (token.level === 1 && onlyLink && localAsset(audio)) {
        output.push(
          `<audio controls preload="none" src="${html(audio.path)}" aria-label="${html(inlineText(children))}"></audio>`,
          renderInline(children),
        );
      } else output.push(renderInline(children));
    } else if (token.type === 'alignment_marker') {
      if (!validMarkers.has(token.map![0])) output.push(`<p>${html(token.content)}</p>`);
    } else if (token.type === 'fence' || token.type === 'code_block') {
      output.push(`<pre><code>${html(token.content)}</code></pre>`);
    } else if (token.type === 'html_block') {
      output.push(`<pre class="literal">${html(token.content)}</pre>`);
    } else if (token.type === 'hr') {
      output.push(token.meta?.emptyRow ? '<p class="empty-row"><br></p>' : '<hr>');
    } else if (tags.has(token.tag) && token.nesting) {
      if (token.hidden) continue;
      const align = token.map ? alignments.get(token.map[0]) : undefined;
      const start = token.tag === 'ol' ? token.attrGet('start') : undefined;
      const attributes =
        token.nesting === 1
          ? `${align ? ` style="text-align:${align}"` : ''}${start && /^\d{1,9}$/u.test(start) ? ` start="${start}"` : ''}`
          : '';
      output.push(
        `<${token.nesting === -1 ? '/' : ''}${token.tag}${attributes}>`,
      );
    }
  }
  return output.join('');
}

export function buildExportHtmlDocument(title: string, body: string, fontCss = ''): string {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: file:; media-src 'self' file:; font-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>${escapeExportHtml(redactExportInvites(title))}</title>
<style>${fontCss}
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f5f3ef;color:#292724;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:17px;line-height:1.8}main{max-width:900px;margin:32px auto;padding:40px;background:#fff;border:1px solid #dedbd4;border-radius:12px}h1{font-size:2rem}h2{font-size:1.5rem}h3{font-size:1.2rem}h1,h2,h3{line-height:1.45;overflow-wrap:anywhere}.metadata,.post-heading{color:#645f56;font-size:.9rem}.subthread{margin-top:40px;border-top:2px solid #dedbd4;padding-top:12px}.post{margin:26px 0;padding-bottom:22px;border-bottom:1px solid #e8e4dd}.reply{margin-left:24px;border-left:3px solid #dedbd4;padding-left:16px}.content{overflow-wrap:anywhere}.content p{white-space:pre-wrap;margin:.8em 0}.content ul,.content ol{padding-left:2em}.content li{white-space:pre-wrap}.content blockquote{margin:1em 0;padding:4px 18px;border-left:4px solid #b8aa93;background:#f7f5f1}.content pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f3f0;padding:16px;border-radius:6px;line-height:1.6}.content code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.content :not(pre)>code{background:#f4f3f0;padding:2px 4px}.content img{max-width:100%;height:auto}.content audio{display:block;max-width:100%;margin:8px 0}.content a{color:#75563c;text-decoration:underline}.content table{border-collapse:collapse;max-width:100%}.content td,.content th{border:1px solid #dedbd4;padding:6px 10px}.empty-row{min-height:1.8em}.missing-media{color:#716c63}footer{margin-top:32px;color:#716c63;font-size:.85rem}@media(max-width:640px){main{margin:0;padding:20px;border:0;border-radius:0}.reply{margin-left:12px}}@media print{body{background:white}main{margin:0;border:0;padding:0}.post{break-inside:avoid}}
.content p{margin:0}
</style></head><body><main>${body}<footer>温油站 · 帖子离线阅读副本；资源降级说明见 export-notes.txt。</footer></main></body></html>\n`;
}
