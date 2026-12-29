import type { DailyReview } from './types';

/** 心情 1–5 的名字，下标 0 是 1 分 */
export const MOOD_LABELS = ['很差', '较差', '一般', '不错', '很好'] as const;

/** 情绪标签：固定一组，可以多选 */
export const EMOTIONS = ['平静', '专注', '满足', '兴奋', '焦虑', '疲惫', '烦躁', '低落'] as const;

/** 写了字、选了心情或情绪，都算写了复盘 */
export const reviewWritten = (r: DailyReview | undefined): r is DailyReview =>
  !!r && (r.mood !== null || r.emotions.length > 0 || [r.winNote, r.blockerNote, r.nextStepNote].some((s) => s.trim().length > 0));

/** 心情 1–5 的颜色（各主题的 --mood-N，从红到绿）；深色卡上和浅色字混一下提亮 */
export const moodColor = (mood: number, onDark = false) =>
  onDark ? `color-mix(in srgb, var(--mood-${mood}) 78%, var(--ink-on-dark))` : `var(--mood-${mood})`;

type ReviewFields = Partial<Omit<DailyReview, 'date' | 'updatedAt'>>;

// 手写和 write_review 沿用字段更新。草案只追加勾选的文字，在保存队列里按预览时的原文核对。
export function updateReview(reviews: DailyReview[], date: string, patch: ReviewFields,
  append?: { original?: DailyReview }) {
  const current = reviews.find(r => r.date === date);
  const review: DailyReview = { date, winNote: '', blockerNote: '', nextStepNote: '', mood: null,
    emotions: [], ...current, ...patch, updatedAt: Date.now() };
  if (append) {
    for (const key of ['winNote', 'blockerNote', 'nextStepNote'] as const) {
      const text = patch[key];
      if (!text) continue;
      if (current?.[key] !== append.original?.[key]) throw new Error('复盘原文已经变化，请核对后重新生成');
      const old = current?.[key] ?? '';
      if (('\n' + old + '\n').includes('\n' + text + '\n')) throw new Error('复盘已有这段内容，请取消重复项');
      review[key] = old ? old + '\n' + text : text;
    }
  }
  return current ? reviews.map(r => r === current ? review : r) : [review, ...reviews];
}
