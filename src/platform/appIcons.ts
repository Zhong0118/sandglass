import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { isTauriRuntime } from '../data/repository';
import { windowsCounts } from './screenTime';

// 图标只在内存里。Windows 便携程序可能要等运行时才能找到，重进页面可以补查。
export const useAppIcons = create<Record<string, string>>(() => ({}));

/** 一次取齐这一页要用的图标 */
export function useLoadAppIcons(names: string[]) {
  const tried = useRef(new Set<string>());
  const key = names.join('\n');
  useEffect(() => {
    if (!key || !isTauriRuntime()) return;
    const icons = useAppIcons.getState();
    const retry = windowsCounts();
    const missing = key.split('\n').filter(name => !tried.current.has(name) &&
      (icons[name] === undefined || (retry && icons[name] === '')));
    if (!missing.length) return;
    missing.forEach(name => tried.current.add(name));
    useAppIcons.setState(Object.fromEntries(missing.map(name => [name, ''])));
    void invoke<Record<string, number[]>>('screen_app_icons', { names: missing }).then(found =>
      useAppIcons.setState(Object.fromEntries(Object.entries(found).map(([name, bytes]) =>
        [name, 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes))])))).catch(() => {});
  }, [key]);
}
