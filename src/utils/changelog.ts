export interface ChangelogEntry {
  /** 「2.7.3」或「1.x」 */
  version: string;
  date: string;
  /** 标题里版本号之外的说明（只有 1.x 那节有） */
  note: string;
  body: string;
}

/**
 * 把 CHANGELOG.md 拆成按版本的段落（最新在前）。
 * 文末的链接定义（[2.7.3]: https://…）去掉；「未发布」一节不算版本。
 * 与 scripts/build-changelog.mjs 的解析口径一致。
 */
export function parseChangelog(raw: string): ChangelogEntry[] {
  const md = raw
    .split('\n')
    .filter((line) => !/^\[[^\]]+\]:\s*\S+\s*$/.test(line))
    .join('\n');
  return md
    .split(/^## /m)
    .slice(1)
    .map((block) => {
      const nl = block.indexOf('\n');
      const head = (nl < 0 ? block : block.slice(0, nl)).trim();
      const body = nl < 0 ? '' : block.slice(nl + 1).trim();
      // 「[2.7.3] - 2026-11-29」或「1.x — 科研工作台 macOS 移植版（2026-08）」
      const m = head.match(/^\[([^\]]+)\]\s*-\s*(\S+)$/);
      return {
        version: m ? m[1] : head.replace(/^\[|\]$/g, '').split(/\s+/)[0],
        date: m ? m[2] : (head.match(/（([^）]+)）/)?.[1] ?? ''),
        note: m ? '' : head.replace(/^\S+\s*[—-]\s*/, '').replace(/（[^）]+）$/, ''),
        body,
      };
    })
    .filter((v) => v.version !== '未发布' && v.body !== '');
}

export const versionLabel = (v: string) => (/^\d/.test(v) && !v.endsWith('.x') ? `v${v}` : v);
