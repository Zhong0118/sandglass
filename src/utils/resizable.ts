/** 可拖宽、可收起的侧栏：宽度范围与收起窄条的宽度 */
export type SidebarSize = { rail: number; min: number; max: number };

export const clampWidth = (w: number, { min, max }: SidebarSize) => Math.round(Math.min(max, Math.max(min, w)));

export const isWidthIn =
  ({ min, max }: SidebarSize) =>
  (v: unknown): v is number =>
    typeof v === 'number' && v >= min && v <= max;

/**
 * 拖动右缘时的落点：拖到窄条和最小宽度的中点以内就收起，否则展开并限制在范围内。
 * 收起时不改记住的宽度，下次展开回到原来的宽度。
 */
export function resolveSidebarDrag(raw: number, size: SidebarSize): { collapsed: true } | { collapsed: false; width: number } {
  if (raw < (size.rail + size.min) / 2) return { collapsed: true };
  return { collapsed: false, width: clampWidth(raw, size) };
}
