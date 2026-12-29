import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useMarks, type DateChange, type MarkKey } from '../../assistant/marks';
import { keyOf, planSchedule, scheduleGraph, type Choices, type ScheduleRequest, type Target } from '../../domain/schedule';
import { commitSchedule, initialChoice } from '../../domain/scheduleDraft';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso, todayIso } from '../../utils/date';
import { DateDiff } from '../DraftMark';
import { Mark } from '../DeliveryMaterial';

const get = useSandglassStore.getState;
const markKey = (t: Target): MarkKey => t.taskId ? `task:${t.taskId}` : t.milestoneId ? `phase:${t.milestoneId}` : `project:${t.projectId}`;
type Row = DateChange & { key: MarkKey; name: string; kind: string };
export type DraftApi = { count: number; lead: string; note: string; warning: string; apply: () => Promise<() => Promise<void>> };

function toggled(values: Set<string>, keys: string[], on: boolean) {
  const next = new Set(values);
  for (const k of keys) if (on) next.add(k); else next.delete(k);
  return next;
}

/** 用现有顺延规则算出改动，同一份结果既列在纸上，也标在页面原来的行上 */
export function ScheduleDraft({ request, keepDeadline, visible, children }: {
  request: ScheduleRequest; keepDeadline?: boolean; visible: boolean; children: (api: DraftApi, list: ReactNode) => ReactNode;
}) {
  const projects = useSandglassStore(s => s.projects);
  const tasks = useSandglassStore(s => s.tasks);
  const graph = useMemo(() => scheduleGraph({ projects, tasks }, request), [projects, tasks, request]);
  const { root } = graph;
  const [choice, choose] = useState<Choices>(() => {
    const base = initialChoice(root, { ...request, scope: request.scope ?? (request.target.taskId || request.target.milestoneId ? undefined : 'linked') });
    if (keepDeadline) base.toggleDeadline.add(request.target.projectId);
    // 说「往后挪」通常连同没做完的内容。已经过去的日期保持原样，都可以在预览里逐项改。
    const today = todayIso();
    for (const { row, task } of planSchedule(graph, base)?.extras ?? []) {
      if (!task) { if (row.end && row.end >= today) base.fields.add(row.key); continue; }
      if (row.start && row.start >= today) base.fields.add(row.key + 'plan');
      if (row.end && row.end >= today) base.fields.add(row.key + 'due');
    }
    return base;
  });
  const plan = useMemo(() => planSchedule(graph, choice), [graph, choice]);
  const rows = useMemo(() => {
    if (!plan || !root?.end) return [];
    const flip = (group: 'skip' | 'fields' | 'toggleDeadline', keys: string[], on: boolean) => () => choose(c => ({ ...c, [group]: toggled(c[group], keys, on) }));
    const shift = (days: number) => choose(c => shiftIso(c.date, days) > root.end! ? { ...c, date: shiftIso(c.date, days) } : c);
    const out: Row[] = [];
    for (const r of plan.rows) if (r.end && r.nextEnd) {
      const on = plan.moves.has(r.key);
      out.push({ key: markKey(r.target), name: r.via && r.project && !r.target.taskId && r.project.id !== root.target.projectId ? r.project.title + ' · ' + r.name : r.name,
        kind: r.target.taskId ? '任务' : r.target.milestoneId ? '阶段' : '项目', from: r.end, to: r.nextEnd, on, ...(r.start && r.nextStart && { start: { from: r.start, to: r.nextStart } }),
        ...(r.key === root.key ? { shift } : r.reason ? {} : { toggle: flip('skip', [r.key], on) }) });
    }
    for (const { row, task } of plan.extras) {
      const from = row.end ?? row.start;
      if (!from) continue;
      const keys = task ? [...(row.start ? [row.key + 'plan'] : []), ...(row.end ? [row.key + 'due'] : [])] : [row.key];
      const on = keys.some(k => choice.fields.has(k));
      out.push({ key: markKey(row.target), name: row.name, kind: task ? '任务' : '阶段', from, to: shiftIso(from, plan.delta), on, toggle: flip('fields', keys, !on),
        ...(!task && row.start && { start: { from: row.start, to: plan.moves.get(row.key)?.nextStart ?? row.start } }) });
    }
    for (const [id, { project, end }] of plan.ext) if (project.deadline) {
      const on = plan.moves.has(keyOf({ projectId: id }));
      out.push({ key: `project:${id}`, name: project.title + ' 截止日', kind: '项目', from: project.deadline, to: end, on,
        toggle: () => choose(c => ({ ...c, toggleDeadline: toggled(c.toggleDeadline, [id], !c.toggleDeadline.has(id)) })) });
    }
    return out;
  }, [plan, root, choice.fields]);
  useEffect(() => {
    if (!visible || !rows.length) return;
    useMarks.setState({ dates: new Map(rows.map(r => [r.key, r])) });
    return () => useMarks.setState({ dates: undefined });
  }, [rows, visible]);
  const overlap = plan?.rows.find(r => r.key !== root?.key && !plan.moves.has(r.key) && r.start && r.start <= plan.moves.get(root!.key)!.nextEnd!);
  const late = [...plan?.ext ?? []].find(([id]) => !plan!.moves.has(keyOf({ projectId: id })));
  const warning = plan?.conflict || (late ? '阶段会晚于「' + late[1].project.title + '」的截止日 ' + late[1].project.deadline!.slice(5) : '') ||
    (overlap ? '「' + overlap.name + '」仍按原期，会和前面重叠' : '') || (plan?.warnings[0] ?? '');
  const api: DraftApi = {
    count: plan?.conflict ? 0 : plan?.moves.size ?? 0,
    lead: plan && root ? '「' + root.name + '」往后 ' + plan.delta + ' 天，到 ' + choice.date.slice(5).replace('-', '/') : root?.reason ? '「' + root.name + '」' + root.reason + '，不能改期' : '请选晚于原截止日的日期',
    note: keepDeadline ? '项目截止日不动' : '', warning,
    apply: () => get().saveAssistantPlan(s => commitSchedule({ projects: s.projects, tasks: s.tasks }, request, choice, plan!)),
  };
  return children(api, <ul className="as-changes">{rows.map(r => <li key={r.key} data-off={!r.on || undefined} data-kind={r.kind}>
    {r.toggle ? <button type="button" role="checkbox" aria-checked={r.on} aria-label={'改期 ' + r.name} onClick={r.toggle}><Mark checked={r.on}/></button> :
      <span className="as-fixed" title={r.on ? '这次要改的对象' : '这一项不动'}>{r.on ? <Mark checked/> : <Lock size={12}/>}</span>}
    <small>{r.kind}</small><span className="min-w-0 flex-1 break-words">{r.name}</span><DateDiff change={r} name={r.name} check={false}/>
  </li>)}</ul>);
}
