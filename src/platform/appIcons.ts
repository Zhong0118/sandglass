import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isTauriRuntime } from '../data/repository';

// 图标只在内存里，按应用名从本机现取。没找到的记成空，本次打开不再重复查。
export const useAppIcons = create<Record<string, string>>(() => ({}));

/** 一次取齐这一页要用的图标 */
export function useLoadAppIcons(names: string[]) {
  const key = names.join('\n');
  useEffect(() => {
    if (!key || !isTauriRuntime()) return;
    const missing = key.split('\n').filter(name => useAppIcons.getState()[name] === undefined);
    if (!missing.length) return;
    useAppIcons.setState(Object.fromEntries(missing.map(name => [name, ''])));
    void invoke<Record<string, number[]>>('screen_app_icons', { names: missing }).then(found =>
      useAppIcons.setState(Object.fromEntries(Object.entries(found).map(([name, bytes]) =>
        [name, 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes))])))).catch(() => {});
  }, [key]);
}
