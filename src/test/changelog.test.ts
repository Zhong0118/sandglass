import { describe, expect, it } from 'vitest';
import { parseChangelog, versionLabel } from '../utils/changelog';
import changelogSource from '../../CHANGELOG.md?raw';
import pkg from '../../package.json';

describe('in-app changelog', () => {
  it('splits versions, strips link refs and skips the unreleased section', () => {
    const raw = [
      '# 更新日志',
      '',
      '## [未发布]',
      '',
      '## [2.1.0] - 2026-11-30',
      '',
      '### 新增',
      '- **甲**：一',
      '',
      '## 1.x — 科研工作台 macOS 移植版（2026-08）',
      '',
      '- 旧版',
      '',
      '[2.1.0]: https://example.com/v2.1.0',
    ].join('\n');
    const v = parseChangelog(raw);
    expect(v.map((x) => x.version)).toEqual(['2.1.0', '1.x']);
    expect(v[0]).toMatchObject({ date: '2026-11-30', note: '' });
    expect(v[0].body).not.toContain('example.com');
    expect(v[1]).toMatchObject({ date: '2026-08', note: '科研工作台 macOS 移植版' });
    expect(versionLabel('2.1.0')).toBe('v2.1.0');
    expect(versionLabel('1.x')).toBe('1.x');
  });

  it('parses the real CHANGELOG with the packaged version on top', () => {
    const v = parseChangelog(changelogSource);
    expect(v.length).toBeGreaterThan(5);
    expect(v[0].version).toBe(pkg.version);
    expect(v.every((x) => x.body.length > 0)).toBe(true);
  });
});
