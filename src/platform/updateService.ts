/**
 * 检查更新（轻量版）：只查 GitHub 上最新的正式发布，有新版就提示并打开下载页，
 * 不在应用里下载替换。草稿与预发布不会被 releases/latest 返回。
 */
export const APP_VERSION = __APP_VERSION__;
export const RELEASES_URL = 'https://github.com/Zhong0118/sandglass/releases/latest';
const LATEST_API = 'https://api.github.com/repos/Zhong0118/sandglass/releases/latest';

const LAST_CHECK_KEY = 'sandglass.update.lastCheck';
const SKIPPED_KEY = 'sandglass.update.skipped';
/** 自动检查的最短间隔；手动检查不受限 */
const AUTO_INTERVAL_MS = 20 * 60 * 60 * 1000;

export interface UpdateInfo {
  version: string;
  url: string;
  publishedAt: string | null;
  /** 发布说明的前几行，去掉 Markdown 标记 */
  summary: string;
}

const parse = (v: string) =>
  v
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);

/** a > b 返回正数，相等 0，a < b 负数；忽略开头的 v 和预发布后缀 */
export function compareVersions(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function summarizeNotes(body: string | null | undefined, maxLines = 3): string {
  if (!body) return '';
  return body
    .split('\n')
    .map((l) => l.replace(/^#+\s*|^[-*]\s+|\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim())
    .filter(Boolean)
    .slice(0, maxLines)
    .join('\n');
}

export type UpdateCheckResult =
  | { status: 'available'; info: UpdateInfo }
  | { status: 'latest'; latest: string }
  | { status: 'error'; message: string };

export async function fetchLatestRelease(current = APP_VERSION): Promise<UpdateCheckResult> {
  try {
    const res = await fetch(LATEST_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (res.status === 404) return { status: 'latest', latest: current }; // 还没有正式发布
    if (!res.ok) return { status: 'error', message: `GitHub 返回 ${res.status}` };
    const data = (await res.json()) as { tag_name?: string; html_url?: string; published_at?: string | null; body?: string | null };
    const tag = data.tag_name ?? '';
    localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
    if (!tag || compareVersions(tag, current) <= 0) return { status: 'latest', latest: tag.replace(/^v/i, '') || current };
    return {
      status: 'available',
      info: {
        version: tag.replace(/^v/i, ''),
        url: data.html_url || RELEASES_URL,
        publishedAt: data.published_at ?? null,
        summary: summarizeNotes(data.body),
      },
    };
  } catch {
    return { status: 'error', message: '连不上 GitHub，稍后再试' };
  }
}

export function shouldAutoCheck(now = Date.now()): boolean {
  const last = Number(localStorage.getItem(LAST_CHECK_KEY) || 0);
  return now - last >= AUTO_INTERVAL_MS;
}

export const skippedVersion = () => localStorage.getItem(SKIPPED_KEY);
export const skipVersion = (v: string) => localStorage.setItem(SKIPPED_KEY, v);
