import { createContext } from 'react';

/**
 * 页头规范（DESIGN.md「信息架构」）：左边标题 + 位置和状态，右边本页唯一的主操作。
 * 顶栏在 App 里，状态和主操作由各页自己算好，经这两个插槽渲染进顶栏（见 PageHeaderSlots.tsx）。
 */
export interface PageHeaderSlots {
  status: HTMLElement | null;
  action: HTMLElement | null;
}

export const PageHeaderSlotsContext = createContext<PageHeaderSlots>({ status: null, action: null });
