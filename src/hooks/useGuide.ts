import { create } from 'zustand';

interface GuideState {
  isOpen: boolean;
  section: number;
  open: (section?: number) => void;
  close: () => void;
  go: (section: number) => void;
}

export const useGuideStore = create<GuideState>((set) => ({
  isOpen: false,
  section: 0,
  open: (section = 0) => set({ isOpen: true, section }),
  close: () => set({ isOpen: false }),
  go: (section) => set({ section }),
}));

export interface GuideSection {
  title: string;
  body: string;
}

/** 指南的唯一来源是 docs/guide.md：按二级标题切成章节（展示站的 guide.html 也由它生成） */
export function splitGuide(md: string): GuideSection[] {
  const out: GuideSection[] = [];
  for (const block of md.split(/^## /m).slice(1)) {
    const nl = block.indexOf('\n');
    out.push({ title: block.slice(0, nl).trim(), body: block.slice(nl + 1).trim() });
  }
  return out;
}
