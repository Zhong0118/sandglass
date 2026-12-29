import { create } from 'zustand';
import type { Row } from './plan';

export type MarkKey = `${'task' | 'phase' | 'deliverable' | 'project' | 'note' | 'due' | 'review' | 'focus'}:${string}`;
export type Mark = { key: MarkKey; number: number; line?: number };
/** 草案里会落到页面某一行的改动，勾选和日期仍由助理那一侧持有。 */
export type DateChange = { from: string; to: string; on: boolean; start?: { from: string; to: string }; toggle?: () => void; shift?: (days: number) => void };
export type StepsDraft = { taskId: string; rows: Row[]; toggle: (i: number) => void; edit: (i: number, title: string) => void };

/** 工作台各页只读这里来显示编号和草案，不改动正式数据，也不依赖助理组件。 */
export const useMarks = create<{ mark?: Mark; dates?: Map<MarkKey, DateChange>; steps?: StepsDraft }>(() => ({}));
export const markOf = (mark: Mark | undefined, key: MarkKey) => mark?.key === key ? mark.number : undefined;
