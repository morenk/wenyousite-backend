import { createHash } from 'node:crypto';
import { ThreadExportFontService } from './thread-export-font.service';
import { FONT_LEGACY_VERSIONS } from '../text-fonts/font-legacy-map';

const versionId = 'tfv_0123456789abcdef0123456789abcdef';
const fontSource = (text: string) => `<span data-wenyou-font-v2="${versionId}">${text}</span>`;

function setup() {
  const bytes = new Map<string, Buffer>();
  function asset(content: string, format: string) {
    const buffer = Buffer.from(content);
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    bytes.set(`${sha256}.${format}`, buffer);
    return { sha256, bytes: buffer.length, format };
  }
  const notice = asset('{"license":"OFL-1.1","text":"synthetic test notice"}', 'json');
  const web = asset('test-woff', 'woff2');
  const unusedWeb = asset('unused-woff', 'woff2');
  const manifest = {
    manifestVersion: 2,
    buildKey: 'a'.repeat(64),
    sourceSha256: 'b'.repeat(64),
    baseWeight: 400,
    baseStyle: 'normal',
    coverage: { codepointCount: 2, unicodeRanges: ['U+0041-0042'] },
    shards: [
      {
        id: 'first',
        family: `WYF2-${'a'.repeat(32)}-first`,
        codepointCount: 1,
        unicodeRanges: ['U+0041'],
        web,
        mobile: asset('test-ttf', 'ttf'),
      },
      {
        id: 'second',
        family: `WYF2-${'a'.repeat(32)}-second`,
        codepointCount: 1,
        unicodeRanges: ['U+0042'],
        web: unusedWeb,
        mobile: asset('unused-ttf', 'ttf'),
      },
    ],
    notices: [notice],
    specimen: asset('test-png', 'png'),
  };
  const descriptor = {
    renderAllowed: true,
    status: 'published',
    manifest: asset(JSON.stringify(manifest), 'json'),
  };
  const fonts = {
    version: jest.fn().mockResolvedValue(descriptor),
    asset: jest
      .fn()
      .mockImplementation(async (_version: string, name: string) => ({ bytes: bytes.get(name)! })),
  };
  const service = new ThreadExportFontService(fonts as never);
  return { service, fonts, descriptor, notice, web, unusedWeb };
}

describe('离线字体打包许可与状态', () => {
  it('只读取使用字形的分片和许可，内嵌字体不依赖 file URL CORS', async () => {
    const { service, fonts, notice, web, unusedWeb } = setup();
    const warnings = new Set<string>();
    const result = await service.prepare([fontSource('A'), fontSource('A')], warnings);
    const font = result.get(versionId)!;
    expect(font.css).toContain('data:font/woff2;base64,');
    expect(font.css).toContain('unicode-range:U+0041');
    expect(font.assets.map((entry) => entry.path)).toEqual([
      `fonts/${notice.sha256}.json`,
      `fonts/${web.sha256}.woff2`,
    ]);
    expect(fonts.asset).not.toHaveBeenCalledWith(versionId, `${unusedWeb.sha256}.woff2`);
    expect(fonts.version).toHaveBeenCalledTimes(2);
    expect(warnings.size).toBe(0);
  });

  it('旧字体走已发布固定版本网关，不抓取旧公共 CDN', async () => {
    const { service, fonts } = setup();
    await service.prepare(['<span data-wenyou-font-v1="source-han-sans">A</span>'], new Set());
    expect(fonts.version).toHaveBeenCalledWith(FONT_LEGACY_VERSIONS.get('source-han-sans'));
  });

  it('不读取撤回、未发布或不可读取版本', async () => {
    const { service, fonts } = setup();
    fonts.version.mockResolvedValue({ renderAllowed: false, manifest: null });
    const warnings = new Set<string>();
    expect((await service.prepare([fontSource('A')], warnings)).size).toBe(0);
    expect(fonts.asset).not.toHaveBeenCalled();
    expect(warnings.size).toBe(1);
  });

  it('读取期间撤回不返回已下载字体和许可', async () => {
    const { service, fonts, descriptor } = setup();
    fonts.version.mockResolvedValueOnce(descriptor).mockResolvedValueOnce({ renderAllowed: false });
    expect((await service.prepare([fontSource('A')], new Set())).size).toBe(0);
  });

  it('哈希不匹配回退，不产生部分字体', async () => {
    const { service, fonts } = setup();
    fonts.asset.mockResolvedValue({ bytes: Buffer.from('tampered') });
    const warnings = new Set<string>();
    expect((await service.prepare([fontSource('A')], warnings)).size).toBe(0);
    expect(warnings.size).toBe(1);
  });

  it('缺失许可声明时不打包字体', async () => {
    const { service, fonts, notice } = setup();
    const read = fonts.asset.getMockImplementation()!;
    fonts.asset.mockImplementation(async (version: string, name: string) => {
      if (name === `${notice.sha256}.json`) throw new Error('MISSING_NOTICE');
      return read(version, name);
    });
    expect((await service.prepare([fontSource('A')], new Set())).size).toBe(0);
  });

  it('停用但仍允许历史阅读的版本继续按现有策略打包', async () => {
    const { service, fonts, descriptor } = setup();
    fonts.version.mockResolvedValue({ ...descriptor, status: 'disabled' });
    expect((await service.prepare([fontSource('A')], new Set())).size).toBe(1);
  });

  it('代码中的字体标记不触发读取', async () => {
    const { service, fonts } = setup();
    expect((await service.prepare([`\`${fontSource('A')}\``], new Set())).size).toBe(0);
    expect(fonts.version).not.toHaveBeenCalled();
  });
});
