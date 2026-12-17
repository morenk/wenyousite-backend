import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildExportHtmlDocument,
  renderExportHtmlContent,
  renderReadablePlainText,
} from './thread-export-renderer';
import { ThreadExportDto, ThreadExportFormat } from './dto/thread-export.dto';
import type { RenderContext } from './thread-export.service';

const context = (): RenderContext => ({
  options: { ...new ThreadExportDto(), format: ThreadExportFormat.HTML },
  assets: new Map([
    [
      'image:https://cdn.invalid/picture.png',
      { path: 'media/001-image.png', buffer: Buffer.from('image') },
    ],
  ]),
  warnings: new Set(),
  webUrl: 'https://wenyou.site',
  diceRolls: [],
});

describe('帖子导出正文渲染', () => {
  it('HTML 序列化不在保留空白的段落和列表中制造额外换行', () => {
    expect(renderExportHtmlContent('甲\n乙', context())).toBe('<p>甲<br>乙</p>');
    expect(renderExportHtmlContent('- 甲\n- 乙', context())).toBe('<ul><li>甲</li><li>乙</li></ul>');
  });
  it.each(['```', '~~~~'])('保留 %s 代码的标点与换行', (fence) => {
    const literal = 'const foo_bar = 2 * 3;\n\n# > ~ _ ` ** <script>alert(1)</script>\n';
    const source = `${fence}js\n${literal}${fence}`;
    expect(renderReadablePlainText(source)).toBe(literal.slice(0, -1));
    const html = renderExportHtmlContent(source, context());
    expect(html).toContain('foo_bar = 2 * 3;');
    expect(html).toContain('\n\n# &gt; ~ _ ` ** &lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('未闭合、缩进及行内代码不丢失', () => {
    expect(renderReadablePlainText('```\na_b * # > ~')).toBe('a_b * # > ~');
    expect(renderReadablePlainText('    a_b * # > ~\n    二行')).toBe('a_b * # > ~\n二行');
    expect(renderReadablePlainText('前 `a_b * # > ~` 后')).toBe('前 a_b * # > ~ 后');
    expect(renderReadablePlainText('foo_bar a > b #标签 3 * 4 ~符号')).toBe(
      'foo_bar a > b #标签 3 * 4 ~符号',
    );
    expect(renderReadablePlainText('\\# 字面 \\*星号\\* &amp; &#35;')).toBe('# 字面 *星号* & #');
  });

  it('完整读取对齐、嵌套列表、引用、格式与本地图片', () => {
    const source =
      '[wenyousite-align-v1-center]: #\n## 居中标题\n\n[wenyousite-align-v1-right]: #\n![地图](https://cdn.invalid/picture.png)\n\n- 第一层\n  1. 第二层\n     - 第三层\n\n3. 第三个编号\n\n> 引用 **粗体** *斜体* ~~删除~~\n> <br />\n> 后文\n\n---';
    const html = renderExportHtmlContent(source, context());
    expect(html).toContain('<h2 style="text-align:center">居中标题</h2>');
    expect(html).toContain('<p style="text-align:right"><img src="media/001-image.png"');
    expect(html).not.toContain('wenyousite-align');
    expect(html).toContain('<ol start="3">');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('<em>斜体</em>');
    expect(html).toContain('<s>删除</s>');
    expect(html).toContain('<hr>');
    const text = renderReadablePlainText(source, context());
    expect(text).toContain('• 第一层\n  1. 第二层\n    • 第三层');
    expect(text).toContain('> 引用 粗体 斜体 删除');
  });

  it('颜色、字体组合只输出经过验证的受控属性', () => {
    const source =
      '<span data-wenyou-font-v1="wenkai" data-wenyou-color-v1="#123456">**字**与*体*</span>';
    const fonts = new Map([['wenkai', { family: 'WYExport-tfv_1234', css: '', assets: [] }]]);
    const html = renderExportHtmlContent(source, context(), fonts);
    expect(html).toContain('color:#123456');
    expect(html).toContain('font-family:&#39;WYExport-tfv_1234&#39;,sans-serif');
    expect(html).toContain('<strong>字</strong>与<em>体</em>');
    expect(renderReadablePlainText(source)).toBe('字与体');
    const literal = '`<span data-wenyou-color-v1="#123456">原样</span>`';
    expect(renderReadablePlainText(literal)).toBe(
      '<span data-wenyou-color-v1="#123456">原样</span>',
    );
  });

  it('邀请始终脱敏，远程媒体不自动加载，恶意 HTML 与 URL 不执行', () => {
    const source =
      '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1)) [invite](https://wenyou.site/join/abcdefghijklmnop)\n\n![外图](https://evil.invalid/tracker.png)';
    const ctx = context();
    ctx.options.includeSourceLinks = true;
    const html = renderExportHtmlContent(source, ctx);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('abcdefghijklmnop');
    expect(html).not.toContain('href="https://wenyou.site/%');
    expect(html).not.toContain('src="https://');
    expect(html).toContain('邀请传送门');
    const document = buildExportHtmlDocument('</title><script>oops</script>', html);
    expect(document).toContain("default-src 'none'");
    expect(document).not.toContain('<script>');
    expect(document).toContain('&lt;/title&gt;');
  });

  it('骰子变为已结算结果，代码和转义字面保持源码', () => {
    const nodeId = '123e4567-e89b-42d3-a456-426614174000';
    const dice = `[[dice:v1:${nodeId}:1d6]]`;
    const ctx = context();
    ctx.diceRolls = [{ nodeId, notation: '1d6', total: 4, results: [4] }];
    const source = `${dice}\n\n\`${dice}\`\n\n\\${dice}`;
    expect(renderReadablePlainText(source, ctx)).toBe(
      `骰子（1d6 = 4，结果：4）\n\n${dice}\n\n${dice}`,
    );
    expect(renderExportHtmlContent(source, ctx)).toContain('<code>[[dice:');
  });

  it('音频使用本地原生控件，不加载未打包音频', () => {
    const href = 'https://cdn.invalid/media/audio/a.mp3';
    const ctx = context();
    ctx.assets = new Map([
      [`audio:${href}`, { path: 'media/002-audio.mp3', buffer: Buffer.from('audio') }],
    ]);
    expect(renderExportHtmlContent(`[雨夜](${href})`, ctx)).toContain(
      '<audio controls preload="none" src="media/002-audio.mp3"',
    );
    const missing = renderExportHtmlContent(`[雨夜](${href})`, context());
    expect(missing).toContain('雨夜');
    expect(missing).not.toContain('https://cdn.invalid');
  });

  const newline = JSON.parse(
    readFileSync(
      resolve(__dirname, '../../contracts/markdown-editor-newline-v1-fixtures.json'),
      'utf8',
    ),
  ) as { cases: Array<{ id: string; markdown: string; lines: string[] }> };
  it.each(
    newline.cases.filter((entry) =>
      ['plain-single', 'plain-empty', 'plain-two-empty'].includes(entry.id),
    ),
  )('显式空段与行内换行不被折叠：$id', (entry) => {
    expect(renderReadablePlainText(entry.markdown)).toBe(entry.lines.join('\n'));
  });

  it('保留首尾空段与代码内连续空白行', () => {
    expect(renderReadablePlainText('<br />\n甲\n<br />')).toBe('\n甲\n');
    expect(renderReadablePlainText('```\n\n甲\n\n\n```')).toBe('\n甲\n\n');
    expect(renderReadablePlainText('- 项目\n\n```\nx_y\n```')).toBe('• 项目\n\nx_y');
  });

  it('编码邀请令牌在代码、链接及普通文字中均脱敏', () => {
    const encoded = '/join/%61bcdefghijklmnop';
    const source = `[邀请](${encoded})\n\n\`${encoded}\``;
    expect(renderReadablePlainText(source)).not.toContain('bcdefghijklmnop');
    const ctx = context();
    ctx.options.includeSourceLinks = true;
    expect(renderExportHtmlContent(source, ctx)).not.toContain('bcdefghijklmnop');
  });
});
