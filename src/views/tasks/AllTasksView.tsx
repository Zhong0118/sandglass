import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleAlert } from 'lucide-react';
import { PageStatus } from '../../components/PageHeaderSlots';
import { Segmented } from '../../components/Segmented';
import { Select } from '../../components/Select';
import { isOverdue, liveTasks } from '../../domain/projectStatus';
import { phaseName } from '../../domain/phase';
import { TASK_BOARD_LABEL, type Project, type Task } from '../../domain/types';
import { useToday } from '../../hooks/useToday';
import { useSandglassStore } from '../../store/useSandglassStore';
import { useTaskColumns } from './useTaskColumns';
import { TaskTableHeader } from './TaskColumns';

const priorities = { high: '高', medium: '中', low: '低' };
const colors = { high: 'var(--danger)', medium: 'var(--warning)', low: 'var(--ink-muted)' };
const rank = { high: 0, medium: 1, low: 2 };
const states = ['all', 'todo', 'doing', 'review'] as const;
const risks = { high: '高优先', overdue: '已逾期', deferred: '顺延 3+' };
type Layout = ReturnType<typeof useTaskColumns>;

function TaskRow({ task, project, today, layout }: { task: Task; project?: Project; today: string; layout: Layout }) {
  const overdue = isOverdue(task, today);
  const phase = project?.milestones.find((m) => m.id === task.milestoneId);
  const path = [project?.title ?? '—', phase && phaseName(phase.title)].filter(Boolean).join(' › ');
  const cells = {
    title: <div className="flex min-w-0 items-start gap-2">
      <button type="button" aria-label={task.done ? '取消完成' : '标为完成'} onClick={() => void useSandglassStore.getState().toggleTaskDone(task.id)}
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] text-[var(--success)]">{task.done && <Check size={12} />}</button>
      <button type="button" onClick={() => useSandglassStore.getState().openTaskDialog({ taskId: task.id })}
        className={`min-w-0 break-words text-left hover:underline ${task.done ? 'line-through text-[var(--ink-muted)]' : 'text-[var(--ink-primary)]'}`}>{task.title}</button>
    </div>,
    project: <span title={path} className="block break-words">{project && <i className="mr-1.5 inline-block size-1.5 rounded-full" style={{ background: project.color }} />}{path}</span>,
    priority: <span style={{ color: colors[task.priority] }}>{priorities[task.priority]}</span>,
    due: <span className="num" style={{ color: overdue ? 'var(--danger)' : undefined }}>{overdue && '逾期 '}{task.dueDate?.slice(5) ?? '—'}</span>,
    status: TASK_BOARD_LABEL[task.boardStatus],
  };
  return <div className="grid items-center border-b border-[var(--hairline)] px-2 py-2 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]" style={{ gridTemplateColumns: layout.template }}>
    {layout.order.map((c) => <div key={c} className={`min-w-0 px-2 ${c === 'title' ? 'text-[13px]' : ''}`}>{cells[c]}</div>)}
  </div>;
}

export function AllTasksView() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const today = useToday();
  const layout = useTaskColumns();
  const [projectId, setProject] = useState('all');
  const [status, setStatus] = useState<typeof states[number]>('all');
  const [includeDone, setDone] = useState(false);
  const [personalOpen, setPersonalOpen] = useState(false);
  const [risk, setRisk] = useState({ high: false, overdue: false, deferred: false });
  useEffect(() => {
    if (projectId !== 'all' && !projects.some((p) => p.id === projectId && p.status !== 'done')) setProject('all');
  }, [projects, projectId]);
  const active = projects.filter((p) => p.status !== 'done');
  const byId = new Map(active.map((p) => [p.id, p]));
  const order = new Map(active.map((p, i) => [p.id, i]));
  const matches = (t: Task) => (includeDone || !t.done) && (projectId === 'all' || projectId === t.projectId)
    && (status === 'all' || t.boardStatus === status) && (!risk.high || t.priority === 'high')
    && (!risk.overdue || isOverdue(t, today)) && (!risk.deferred || t.deferCount >= 3);
  const rows = liveTasks(tasks, projects).filter(matches).sort((a, b) =>
    (order.get(a.projectId ?? '') ?? active.length) - (order.get(b.projectId ?? '') ?? active.length) || rank[a.priority] - rank[b.priority]);
  const personal = tasks.filter((t) => t.personalTodoLane && !t.projectId && matches(t)).sort((a, b) => a.createdAt - b.createdAt);
  const renderRow = (t: Task) => <TaskRow key={t.id} task={t} project={byId.get(t.projectId ?? '')} layout={layout} today={today} />;

  return <div className="flex min-w-0 flex-col gap-3">
    <PageStatus>{rows.length + personal.length} 项</PageStatus>
    <div className="flex flex-wrap items-center gap-2">
      <Select ariaLabel="筛选项目" value={projectId} onChange={setProject} className="max-w-[200px]"
        options={[{ value: 'all', label: '全部项目' }, ...active.map((p) => ({ value: p.id, label: p.title, dot: p.color }))]} />
      <Segmented label="任务状态" value={status} onChange={setStatus} options={states.map((key) => ({ key, label: key === 'all' ? '全部' : TASK_BOARD_LABEL[key] }))} />
      <i className="h-4 w-px bg-[var(--hairline-strong)]" />
      {(Object.keys(risks) as (keyof typeof risks)[]).map((key) => {
        const tone = key === 'deferred' ? 'warning' : 'danger';
        return <button type="button" key={key} aria-pressed={risk[key]} onClick={() => setRisk({ ...risk, [key]: !risk[key] })}
          className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border px-2 py-1 text-xs"
          style={{ borderColor: risk[key] ? `var(--${tone})` : 'var(--hairline)', color: risk[key] ? `var(--${tone})` : 'var(--ink-muted)', background: risk[key] ? `var(--${tone}-soft)` : undefined }}>
          {key === 'overdue' && <CircleAlert size={11} />}{risks[key]}
        </button>;
      })}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)]">
      <span>{includeDone ? '全部任务' : '全部未完成任务'} · 含无截止日 · 不含已归档项目</span>
      <label className="flex items-center gap-1"><input type="checkbox" checked={includeDone} onChange={(e) => setDone(e.target.checked)} />含已完成</label>
    </div>
    <div className="sg-l1 min-w-0 overflow-x-auto">
      <div className="w-max min-w-full">
        <TaskTableHeader layout={layout} />
        {rows.map(renderRow)}
        {!rows.length && <p className="p-4 text-xs text-[var(--ink-muted)]">{personal.length ? '没有符合条件的项目任务' : '没有符合条件的任务'}</p>}
        {!!personal.length && <button type="button" aria-expanded={personalOpen} onClick={() => setPersonalOpen(!personalOpen)} className="flex items-center gap-2 px-4 py-2 text-xs">
          {personalOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}临时待办 · {personal.length}
        </button>}
        {personalOpen && personal.map(renderRow)}
      </div>
    </div>
  </div>;
}
