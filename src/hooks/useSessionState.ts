import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** 页面自己的视角、筛选（甘特的范围、笔记的选中项等）：换页再回来还在；只在内存里，重启后恢复默认 */
const memory = new Map<string, unknown>();

/** 换页前调整目标页记住的视角，其余视角沿用原值。 */
export function replaceSessionState<T>(key: string, previous: T, next: T) {
  if (memory.get(key) === previous) memory.set(key, next);
}

/** 从别的页跳过来时直接定好目标页的视角（例如复盘「看这天的安排」打开日历那一周） */
export function setSessionState<T>(key: string, value: T) {
  memory.set(key, value);
}

export function useSessionState<T>(key: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() =>
    memory.has(key) ? (memory.get(key) as T) : initial instanceof Function ? initial() : initial,
  );
  useEffect(() => {
    memory.set(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}

/** 内层滚动容器离开时才记录位置，滚动途中不触发渲染。 */
export function useSessionScroll(key: string, initialTop = 0) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pos = memory.get(key) as { top: number; left: number } | undefined;
    el.scrollTop = pos?.top ?? initialTop;
    el.scrollLeft = pos?.left ?? 0;
    return () => setSessionState(key, { top: el.scrollTop, left: el.scrollLeft });
  }, [key, initialTop]);
  return ref;
}

/** 测试之间清掉，免得上一个测试的页面状态带进来 */
export function clearSessionState() {
  memory.clear();
}
