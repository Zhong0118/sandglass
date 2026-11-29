import { useCallback, useState } from 'react';
import { isStressPreview } from '../data/repository';

/** 只存在本机界面里的偏好（侧栏宽度、列表排法等），不进数据文件；写不进去也不影响使用 */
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
  const save = useCallback(
    (next: T) => {
      setValue(next);
      if (isStressPreview()) return;
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // 偏好写不进去不影响使用
      }
    },
    [key],
  );
  return [value, save] as const;
}
