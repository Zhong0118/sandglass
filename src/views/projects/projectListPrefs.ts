import { useState } from 'react';
import { isStressPreview } from '../../data/repository';

export const SIDEBAR_MIN = 168;
export const SIDEBAR_MAX = 380;
export const SIDEBAR_DEFAULT = 224;

export const clampSidebarWidth = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));

/** 项目列表的排法、侧栏宽度等只存在本机界面里（和笔记排序一样），不进数据文件 */
export function useLocalPref<T>(key: string, fallback: T, valid: (v: unknown) => v is T) {
  const [value, setValue] = useState<T>(() => {
    if (isStressPreview() || typeof window === 'undefined') return fallback;
    try {
      const raw = window.localStorage.getItem(key);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      return valid(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  });
  const save = (next: T) => {
    setValue(next);
    if (isStressPreview()) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // 偏好写不进去不影响使用
    }
  };
  return [value, save] as const;
}
