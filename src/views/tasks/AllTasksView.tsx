import { useEffect, useRef } from 'react';
import { useSessionState } from '../../hooks/useSessionState';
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

const PAGE_SIZE = 20;
const priorities = { high: '高', medium: '中', low: '低' };
const colors = { high: 'var(--danger)', medium: 'var(--warning)', low: 'var(--ink-muted)' };
const rank = { high: 0, medium: 1, low: 2 };
const states = ['active', 'todo', 'doing', 'review', 'done'] as const;
const STATE_LABEL = { active: '未完成', ...TASK_BOARD_LABEL };
const STATUS_TAG = {
  todo: { color: 'var(--ink-muted)', bg: 'var(--badge-bg)' },
  doing: { color: 'var(--accent-ink)', bg: 'var(--accent-soft)' },
  review: { color: 'var(--warning)', bg: 'var(--warning-soft)' },
  done: { color: 'var(--success)', bg: 'var(--success-soft)' },
};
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
    status: <span className="inline-flex w-fit items-center rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-medium"
      style={{ color: STATUS_TAG[task.boardStatus].color, background: STATUS_TAG[task.boardStatus].bg }}>
      {TASK_BOARD_LABEL[task.boardStatus]}
    </span>,
  };
  return <div className="grid border-b border-[var(--hairline)] px-2 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]" style={{ gridTemplateColumns: layout.template }}>
    {layout.order.map((c) => <div key={c} style={{ transform: `var(--task-col-${c}, none)`, transition: `var(--task-col-${c}-transition, none)`,
      background: `var(--task-col-${c}-bg, transparent)`, zIndex: `var(--task-col-${c}-z, auto)` }}
      className={`relative flex min-w-0 flex-col justify-center px-2 py-2 ${c === 'title' ? 'text-[13px]' : ''}`}>{cells[c]}</div>)}
  </div>;
}

export function AllTasksView() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const today = useToday();
  const layout = useTaskColumns();
  const table = useRef<HTMLDivElement>(null);
  const [page, setPage] = useSessionState('tasks.page', 1);
  const [projectId, setProject] = useSessionState('tasks.project', 'all');
  const [status, setStatus] = useSessionState<typeof states[number]>('tasks.status', 'active');
  const [personalOpen, setPersonalOpen] = useSessionState('tasks.personal', false);
  const [risk, setRisk] = useSessionState('tasks.risk', { high: false, overdue: false, deferred: false });
  useEffect(() => {
    if (projectId !== 'all' && !projects.some((p) => p.id === projectId && p.status !== 'done')) {
      setProject('all');
      setPage(1);
    }
  }, [projects, projectId, setProject, setPage]);
  const active = projects.filter((p) => p.status !== 'done');
  const byId = new Map(active.map((p) => [p.id, p]));
  const order = new Map(active.map((p, i) => [p.id, i]));
  const matches = (t: Task) => {
    if (t.done !== (status === 'done')) return false;
    if (status !== 'active' && t.boardStatus !== status) return false;
    if (projectId !== 'all' && projectId !== t.projectId) return false;
    if (risk.high && t.priority !== 'high') return false;
    if (risk.overdue && !isOverdue(t, today)) return false;
    if (risk.deferred && t.deferCount < 3) return false;
    return true;
  };
  const rows = liveTasks(tasks, projects).filter(matches).sort((a, b) =>
    (order.get(a.projectId ?? '') ?? active.length) - (order.get(b.projectId ?? '') ?? active.length) || rank[a.priority] - rank[b.priority]);
  const personal = tasks.filter((t) => t.personalTodoLane && !t.projectId && matches(t)).sort((a, b) => a.createdAt - b.createdAt);
  const total = rows.length + (personalOpen ? personal.length : 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, total);
  const projectPage = rows.slice(start, end);
  const personalPage = personalOpen ? personal.slice(Math.max(0, start - rows.length), Math.max(0, end - rows.length)) : [];
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages, setPage]);
  function goToPage(next: number) {
    setPage(next);
    table.current?.scrollIntoView?.({ block: 'start' });
  }
  const renderRow = (t: Task) => <TaskRow key={t.id} task={t} project={byId.get(t.projectId ?? '')} layout={layout} today={today} />;

  return <div className="flex min-w-0 flex-col gap-3">
    <PageStatus>{rows.length + personal.length} 项</PageStatus>
    <div className="flex flex-wrap items-center gap-2">
      <Select ariaLabel="筛选项目" value={projectId} onChange={(id) => { setProject(id); setPage(1); }} className="max-w-[200px]"
        options={[{ value: 'all', label: '全部项目' }, ...active.map((p) => ({ value: p.id, label: p.title, dot: p.color }))]} />
      <Segmented label="任务状态" value={status} onChange={(next) => {
        setStatus(next);
        if (next === 'done') setRisk({ ...risk, overdue: false });
        setPage(1);
      }} options={states.map((key) => ({ key, label: STATE_LABEL[key] }))} />
      <i className="h-4 w-px bg-[var(--hairline-strong)]" />
      {(Object.keys(risks) as (keyof typeof risks)[]).map((key) => {
        const tone = key === 'deferred' ? 'warning' : 'danger';
        const disabled = key === 'overdue' && status === 'done';
        return <button type="button" key={key} aria-pressed={risk[key]} disabled={disabled} onClick={() => { setRisk({ ...risk, [key]: !risk[key] }); setPage(1); }}
          className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40"
          style={{ borderColor: risk[key] ? `var(--${tone})` : 'var(--hairline)', color: risk[key] ? `var(--${tone})` : 'var(--ink-muted)', background: risk[key] ? `var(--${tone}-soft)` : undefined }}>
          {key === 'overdue' && <CircleAlert size={11} />}{risks[key]}
        </button>;
      })}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)]">
      <span>{status === 'done' ? '已完成任务' : '未完成任务'} · 含无截止日 · 不含已归档项目</span>
    </div>
    <div className="sg-l1 min-w-0 overflow-x-auto">
      <div ref={table} className="isolate w-max min-w-full">
        <TaskTableHeader layout={layout} table={table} />
        {projectPage.map(renderRow)}
        {!rows.length && <p className="p-4 text-xs text-[var(--ink-muted)]">{personal.length ? '没有符合条件的项目任务' : '没有符合条件的任务'}</p>}
        {!!personal.length && <button type="button" aria-expanded={!!personalPage.length} onClick={() => {
          if (personalPage.length) setPersonalOpen(false);
          else {
            setPersonalOpen(true);
            setPage(Math.floor(rows.length / PAGE_SIZE) + 1);
          }
        }} className="flex items-center gap-2 px-4 py-2 text-xs">
          {personalPage.length ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {end <= rows.length && rows.length >= current * PAGE_SIZE ? '查看临时待办' : '临时待办'} · {personal.length}
        </button>}
        {personalPage.map(renderRow)}
      </div>
    </div>
    {pages > 1 && <nav aria-label="任务表分页" className="flex items-center justify-end gap-3 text-xs text-[var(--ink-muted)]">
      <span className="num" aria-live="polite">第 {start + 1}–{end} 项，共 {total} 项</span>
      <button type="button" className="sg-link disabled:opacity-40" disabled={current === 1} onClick={() => goToPage(current - 1)}>上一页</button>
      <button type="button" className="sg-link disabled:opacity-40" disabled={current === pages} onClick={() => goToPage(current + 1)}>下一页</button>
    </nav>}
  </div>;
}
