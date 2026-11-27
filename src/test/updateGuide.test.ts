import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareVersions, fetchLatestRelease, shouldAutoCheck, summarizeNotes } from '../platform/updateService';
import { splitGuide } from '../hooks/useGuide';
import guide from '../../docs/guide.md?raw';

describe('检查更新', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('版本号按数字逐段比较，忽略 v 前缀与预发布后缀', () => {
    expect(compareVersions('v2.1.0', '2.0.9')).toBeGreaterThan(0);
    expect(compareVersions('2.10.0', '2.9.0')).toBeGreaterThan(0);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('2.0', '2.0.1')).toBeLessThan(0);
    expect(compareVersions('2.1.0-beta.1', '2.1.0')).toBe(0);
  });

  it('发布说明摘要去掉 Markdown 标记', () => {
    expect(summarizeNotes('## 新增\n- **周报**：按自然周\n更新内容见 [CHANGELOG](https://x)', 3)).toBe('新增\n周报：按自然周\n更新内容见 CHANGELOG');
  });

  it('有更高版本时返回下载信息，并记下检查时间', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v2.1.0', html_url: 'https://github.com/x/releases/tag/v2.1.0', body: '修复若干问题' }), { status: 200 })),
    );
    const res = await fetchLatestRelease('2.0.0');
    expect(res).toMatchObject({ status: 'available', info: { version: '2.1.0', summary: '修复若干问题' } });
    expect(shouldAutoCheck()).toBe(false);
  });

  it('同版本、还没有正式发布、网络失败都不会误报', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v2.0.0' }), { status: 200 })));
    expect((await fetchLatestRelease('2.0.0')).status).toBe('latest');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    expect((await fetchLatestRelease('2.0.0')).status).toBe('latest');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect((await fetchLatestRelease('2.0.0')).status).toBe('error');
  });
});

describe('使用指南', () => {
  it('按二级标题切成章节，第一章是核心概念', () => {
    const sections = splitGuide(guide);
    expect(sections.length).toBeGreaterThanOrEqual(8);
    expect(sections[0].title).toBe('核心概念');
    expect(sections.every((s) => s.body.length > 40)).toBe(true);
    expect(sections.map((s) => s.title)).toContain('常见问题');
  });
});
