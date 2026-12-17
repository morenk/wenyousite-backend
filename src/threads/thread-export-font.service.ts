import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { parseTextFonts } from '../common/text-colors';
import { FontQueryService } from '../text-fonts/font-query.service';
import { FONT_LEGACY_VERSIONS } from '../text-fonts/font-legacy-map';
import { FONT_DOCUMENT_MAX_BYTES, validateFontManifest } from '../text-fonts/font-manifest';
import type { FontAssetDto } from '../text-fonts/dto/font-public.dto';
import type { ExportFont } from './thread-export-renderer';
import type { PreparedAsset } from './thread-export.service';

const FONT_EXPORT_BYTES = 32 * 1024 * 1024;
const FONT_EXPORT_VERSIONS = 16;

@Injectable()
export class ThreadExportFontService {
  constructor(private readonly fonts: FontQueryService) {}

  async prepare(contents: string[], warnings: Set<string>): Promise<Map<string, ExportFont>> {
    const usages = new Map<string, { aliases: Set<string>; points: Set<number> }>();
    for (const content of contents) {
      for (const range of parseTextFonts(content)) {
        const version =
          range.fontVersion === 2 ? range.fontId : FONT_LEGACY_VERSIONS.get(range.fontId);
        if (!version) {
          warnings.add('部分历史字体没有可授权的当前资源，已回退系统字体并保留文字。');
          continue;
        }
        if (!usages.has(version) && usages.size >= FONT_EXPORT_VERSIONS) {
          warnings.add('档案字体超过 16 个版本，其余文字使用系统字体。');
          continue;
        }
        const usage = usages.get(version) ?? {
          aliases: new Set<string>(),
          points: new Set<number>(),
        };
        usage.aliases.add(range.fontId);
        for (const character of range.content) usage.points.add(character.codePointAt(0)!);
        usages.set(version, usage);
      }
    }
    const result = new Map<string, ExportFont>();
    const cachedAssets = new Map<string, PreparedAsset>();
    let totalBytes = 0;
    for (const [versionId, usage] of usages) {
      try {
        const descriptor = await this.fonts.version(versionId);
        if (
          !descriptor.renderAllowed ||
          !descriptor.manifest ||
          descriptor.manifest.bytes > FONT_DOCUMENT_MAX_BYTES
        )
          throw new Error('FONT_EXPORT_UNAVAILABLE');
        const pending = new Map<string, PreparedAsset>();
        let pendingBytes = 0;
        const read = async (asset: FontAssetDto): Promise<PreparedAsset> => {
          const name = `${asset.sha256}.${asset.format}`;
          const path = `fonts/${name}`;
          const cached = cachedAssets.get(path) ?? pending.get(path);
          if (cached) return cached;
          if (totalBytes + pendingBytes + asset.bytes > FONT_EXPORT_BYTES)
            throw new Error('FONT_EXPORT_BUDGET');
          const downloaded = await this.fonts.asset(versionId, name);
          if (
            downloaded.bytes.length !== asset.bytes ||
            createHash('sha256').update(downloaded.bytes).digest('hex') !== asset.sha256
          )
            throw new Error('FONT_EXPORT_INTEGRITY');
          const prepared = { path, buffer: downloaded.bytes };
          pending.set(path, prepared);
          pendingBytes += prepared.buffer.length;
          return prepared;
        };
        const manifestAsset = await read(descriptor.manifest);
        const manifest = validateFontManifest(JSON.parse(manifestAsset.buffer.toString('utf8')));
        const points = [...usage.points].sort((left, right) => left - right);
        const shards = manifest.shards.filter((shard) =>
          shard.unicodeRanges.some((range) => {
            const [first, last] = range
              .slice(2)
              .split('-')
              .map((point) => parseInt(point, 16));
            let low = 0,
              high = points.length;
            while (low < high) {
              const middle = Math.floor((low + high) / 2);
              if (points[middle] < first) low = middle + 1;
              else high = middle;
            }
            return low < points.length && points[low] <= (last ?? first);
          }),
        );
        if (!shards.length) throw new Error('FONT_EXPORT_NO_GLYPHS');
        const assets: PreparedAsset[] = [];
        for (const notice of manifest.notices) assets.push(await read(notice));
        const family = `WYExport-${versionId}`;
        const css: string[] = [];
        for (const shard of shards) {
          const asset = await read(shard.web);
          assets.push(asset);
          css.push(
            `@font-face{font-family:'${family}';src:url('data:font/woff2;base64,${asset.buffer.toString('base64')}') format('woff2');font-weight:400;font-style:normal;font-display:swap;unicode-range:${shard.unicodeRanges.join(',')}}`,
          );
        }
        const current = await this.fonts.version(versionId);
        if (!current.renderAllowed || current.manifest?.sha256 !== descriptor.manifest.sha256)
          throw new Error('FONT_EXPORT_STATE_CHANGED');
        for (const asset of pending.values()) cachedAssets.set(asset.path, asset);
        totalBytes += pendingBytes;
        const font = { family, css: css.join('\n'), assets };
        for (const alias of usage.aliases) result.set(alias, font);
      } catch {
        warnings.add(
          '部分字体不可用、已撤回、校验失败或超过 32 MiB 预算；保留文字并使用系统字体，不从外部补下载。',
        );
      }
    }
    return result;
  }
}
