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
