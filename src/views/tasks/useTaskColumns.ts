import { useState } from 'react';
import { useLocalPref } from '../../hooks/useLocalPref';

export const labels = { title: '任务', project: '项目·阶段', priority: '优先级', due: '截止日', status: '状态' };
export type Column = keyof typeof labels;
const initial: Column[] = ['title', 'project', 'priority', 'due', 'status'];
export const defaults = { title: 250, project: 165, priority: 76, due: 100, status: 78 };
export const minimum = { title: 130, project: 90, priority: 70, due: 76, status: 68 };
export const maximum = (col: Column) => col === 'title' || col === 'project' ? 640 : 220;

export function useTaskColumns() {
  const [order, saveOrder] = useLocalPref('sandglass.taskTable.order', initial,
    (v): v is Column[] => Array.isArray(v) && v.length === initial.length && v[0] === 'title' && initial.every((c) => v.includes(c)));
  const [saved, save] = useLocalPref('sandglass.taskTable.widths', defaults,
    (v): v is typeof defaults => typeof v === 'object' && !!v && initial.every((c) => {
      const width = Reflect.get(v, c);
      return typeof width === 'number' && width >= minimum[c] && width <= maximum(c);
    }));
  const [draft, setDraft] = useState<typeof defaults | null>(null);
  const widths = draft ?? saved;
  function resize(c: Column, raw: number, commit: boolean) {
    const next = { ...saved, [c]: Math.round(Math.max(minimum[c], Math.min(maximum(c), raw))) };
    if (commit) { save(next); setDraft(null); }
    else setDraft(next);
  }
  return { order, saveOrder, widths, resize, template: order.map((c) => widths[c] + 'px').join(' ') };
}

