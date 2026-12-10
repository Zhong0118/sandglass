import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { PageStatus } from '../../components/PageHeaderSlots';
import { isOverdue, liveTasks, personalTodos } from '../../domain/projectStatus';
import { phaseName } from '../../domain/phase';
import { useSandglassStore } from '../../store/useSandglassStore';
import { todayIso } from '../../utils/date';
import type { Project, Task } from '../../domain/types';

const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' } as const;
const PRIORITY_COLOR = {
  high: 'var(--destructive)',
  medium: 'var(--warning)',
  low: 'var(--ink-muted)',
} as const;
const BOARD_LABEL = { todo: '待办', doing: '进行中', review: '待审', done: '完成' } as const;

type Filter = {
  projectId: string;
  status: 'all' | 'doing' | 'todo' | 'review';
  priority: 'all' | 'high' | 'medium' | 'low';
  overdue: boolean;
  deferred: boolean;
};

function phaseTitle(projects: Project[], projectId: string | null, milestoneId: string | null): string {
  if (!projectId || !milestoneId) return '';
  const p = projects.find((x) => x.id === projectId);
  const m = p?.milestones?.find((x) => x.id === milestoneId);
  return m ? phaseName(m.title) : '';
}

function TaskRow({ task, project }: { task: Task; project: Project | undefined }) {
  const toggleTaskDone = useSandglassStore((s) => s.toggleTaskDone);
  const openTaskDialog = useSandglassStore((s) => s.openTaskDialog);
  const projects = useSandglassStore((s) => s.projects);
  const today = todayIso();
  const overdue = isOverdue(task, today);
  const phase = phaseTitle(projects, task.projectId, task.milestoneId);
  const projectLabel = project ? project.title : '—';

  return (
    <div
      className="grid items-center gap-3 border-b px-4 py-2.5 text-[13px] hover:bg-[var(--bg-hover)]"
      style={{
        gridTemplateColumns: '1fr 160px 52px 90px 72px',
        borderColor: 'var(--hairline)',
      }}
    >
      {/* 任务名 + 勾完成 */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => void toggleTaskDone(task.id)}
          aria-label={task.done ? '取消完成' : '标为完成'}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border-[1.5px] transition-colors hover:bg-[var(--accent-soft)]"
          style={{ borderColor: overdue ? 'var(--destructive)' : 'var(--hairline-strong)' }}
        />
        <button
          type="button"
          onClick={() => openTaskDialog({ taskId: task.id })}
          className="min-w-0 truncate text-left hover:text-[var(--accent-ink)]"
          style={{ color: task.done ? 'var(--ink-muted)' : 'var(--ink-primary)', textDecoration: task.done ? 'line-through' : undefined }}
        >
          {task.title}
        </button>
      </div>

      {/* 项目·阶段 */}
      <div className="min-w-0 truncate text-xs" style={{ color: 'var(--ink-muted)' }}>
        {project && (
          <span className="mr-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full align-middle" style={{ background: project.color }} />
        )}
        {projectLabel}
        {phase ? <span className="ml-1 opacity-60">/ {phase}</span> : null}
      </div>

      {/* 优先级 */}
      <div className="text-xs font-medium" style={{ color: PRIORITY_COLOR[task.priority] }}>
        {PRIORITY_LABEL[task.priority]}
      </div>

      {/* 截止日 */}
      <div className="font-mono-num text-xs" style={{ color: overdue ? 'var(--destructive)' : 'var(--ink-muted)' }}>
        {task.dueDate ? (overdue ? `逾期 ${task.dueDate.slice(5)}` : task.dueDate.slice(5)) : '—'}
      </div>

      {/* 看板状态 */}
      <div className="text-right text-xs" style={{ color: 'var(--ink-muted)' }}>
        {BOARD_LABEL[task.boardStatus]}
      </div>
    </div>
  );
}

function HeaderRow() {
  return (
    <div
      className="grid gap-3 border-b px-4 py-2 text-[11.5px] font-semibold select-none"
      style={{
        gridTemplateColumns: '1fr 160px 52px 90px 72px',
        borderColor: 'var(--hairline-strong)',
        color: 'var(--ink-muted)',
        background: 'var(--bg-sidebar)',
      }}
    >
      <span>任务</span>
      <span>项目·阶段</span>
      <span>优先级</span>
      <span>截止日</span>
      <span className="text-right">状态</span>
    </div>
  );
}

export function AllTasksView() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const today = todayIso();

  const [filter, setFilter] = useState<Filter>({
    projectId: 'all',
    status: 'all',
    priority: 'all',
    overdue: false,
    deferred: false,
  });
  const [personalOpen, setPersonalOpen] = useState(false);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== 'done'),
    [projects],
  );
  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  const { pending: personalPending } = useMemo(
    () => personalTodos(tasks, today),
    [tasks, today],
  );

  // 对临时待办应用优先级和逾期筛选（临时待办无项目/状态维度）
  const filteredPersonal = useMemo(() => {
    if (filter.projectId !== 'all') return [];
    return personalPending
      .filter(t => filter.priority === 'all' || t.priority === filter.priority)
      .filter(t => !filter.overdue || isOverdue(t, today))
      .filter(t => !filter.deferred || t.deferCount >= 3);
  }, [personalPending, filter, today]);

  const live = useMemo(() => liveTasks(tasks, projects), [tasks, projects]);

  const filtered = useMemo(() => {
    return live
      .filter((t) => !t.done)
      .filter((t) => filter.projectId === 'all' || t.projectId === filter.projectId)
      .filter((t) => filter.status === 'all' || t.boardStatus === filter.status)
      .filter((t) => filter.priority === 'all' || t.priority === filter.priority)
      .filter((t) => !filter.overdue || isOverdue(t, today))
      .filter((t) => !filter.deferred || t.deferCount >= 3)
      .sort((a, b) => {
        const pa = projectMap.get(a.projectId ?? '') ?? null;
        const pb = projectMap.get(b.projectId ?? '') ?? null;
        const pidx = (p: typeof pa) => (p ? activeProjects.indexOf(p) : 999);
        if (pidx(pa) !== pidx(pb)) return pidx(pa) - pidx(pb);
        const prio = { high: 0, medium: 1, low: 2 } as const;
        return prio[a.priority] - prio[b.priority];
      });
  }, [live, filter, today, projectMap, activeProjects]);

  const hasPersonal = filteredPersonal.length > 0;

  const chip = (label: string, active: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className="rounded-[var(--radius-sm)] px-2 py-0.5 text-[12px] font-medium transition-colors"
      style={{
        background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
        color: active ? 'var(--accent-ink)' : 'var(--ink-muted)',
        border: '1px solid var(--hairline-strong)',
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageStatus>{`${filtered.length} 项`}</PageStatus>

      {/* 筛选栏 */}
      <div className="sg-l1 flex flex-wrap items-center gap-2 px-4 py-3">
        {/* 项目筛选 */}
        <select
          value={filter.projectId}
          onChange={(e) => setFilter((f) => ({ ...f, projectId: e.target.value }))}
          className="rounded-[var(--radius-sm)] border px-2 py-0.5 text-[12px]"
          style={{ borderColor: 'var(--hairline-strong)', background: 'var(--bg-surface)', color: 'var(--ink-primary)' }}
        >
          <option value="all">全部项目</option>
          {activeProjects.map((p) => (
            <option key={p.id} value={p.id}>{p.title}</option>
          ))}
        </select>

        {/* 看板状态 */}
        {chip('进行中', filter.status === 'doing', () => setFilter((f) => ({ ...f, status: f.status === 'doing' ? 'all' : 'doing' })))}
        {chip('待办', filter.status === 'todo', () => setFilter((f) => ({ ...f, status: f.status === 'todo' ? 'all' : 'todo' })))}

        {/* 优先级 */}
        {chip('高优先', filter.priority === 'high', () => setFilter((f) => ({ ...f, priority: f.priority === 'high' ? 'all' : 'high' })))}

        {/* 语义过滤 */}
        {chip('已逾期', filter.overdue, () => setFilter((f) => ({ ...f, overdue: !f.overdue })))}
        {chip('顺延3+', filter.deferred, () => setFilter((f) => ({ ...f, deferred: !f.deferred })))}
      </div>

      {/* 表格 */}
      <div className="sg-l1 overflow-hidden rounded-[var(--radius-lg)]" style={{ border: '1px solid var(--hairline-strong)' }}>
        <HeaderRow />
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm" style={{ color: 'var(--ink-muted)' }}>
            没有符合条件的未完成任务
          </div>
        ) : (
          filtered.map((t) => (
            <TaskRow key={t.id} task={t} project={projectMap.get(t.projectId ?? '') ?? undefined} />
          ))
        )}
      </div>

      {/* 临时待办折叠组 */}
      {hasPersonal && (
        <div className="sg-l1 overflow-hidden rounded-[var(--radius-lg)]" style={{ border: '1px solid var(--hairline-strong)' }}>
          <button
            type="button"
            onClick={() => setPersonalOpen((v) => !v)}
            className="flex w-full items-center gap-2 px-4 py-3 text-[13px] font-semibold hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-primary)' }}
          >
            {personalOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            临时待办
            <span className="font-mono-num ml-1 text-xs font-normal" style={{ color: 'var(--ink-muted)' }}>
              {filteredPersonal.length}
            </span>
          </button>
          {personalOpen && filteredPersonal.map((t) => (
            <TaskRow key={t.id} task={t} project={undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
