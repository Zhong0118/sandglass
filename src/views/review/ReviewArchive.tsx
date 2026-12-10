import { Segmented } from '../../components/Segmented';
import { useMemo, useState } from 'react';
import { Archive, Copy, Download, Search } from 'lucide-react';
import { PageAction, PageActionButton } from '../../components/PageHeaderSlots';
import { EmptyState } from '../../components/EmptyState';
import { Select } from '../../components/Select';
import { DELIVERABLE_TONE } from '../../components/statusOptions';
import { phaseName } from '../../domain/phase';
import { DELIVERABLE_STATUS_LABEL } from '../../domain/types';
import { useSessionState } from '../../hooks/useSessionState';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { buildProjectPhaseReportMarkdown } from '../../utils/artifactExport';
import { isoDateOfTs, todayIso } from '../../utils/date';
import { PhaseReportButton } from '../../components/PhaseReportButton';

const PAGE_SIZE = 4;
const states = ['全部', '进行中', '已结束'] as const;

export function ReviewArchive() {
  const [mode, setMode] = useSessionState<'phase' | 'tasks'>('review.archive.mode', 'phase');
  const [historyPage, setHistoryPage] = useState(1);
  const tasks = useSandglassStore((s) => s.tasks);
  const projects = useSandglassStore((s) => s.projects);
  const [projectId, setProject] = useSessionState('review.archive.project', 'all');
  const [status, setStatus] = useSessionState<typeof states[number]>('review.archive.status', '全部');
  const [query, setQuery] = useSessionState('review.archive.query', '');
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return projects.filter((p) => projectId === 'all' || p.id === projectId).flatMap((project) =>
      project.milestones.flatMap((phase) => {
        if (!phase.done && !phase.summary.trim()) return [];
        const deliverables = project.deliverables.filter((d) => d.milestoneId === phase.id);
        if (status !== '全部' && phase.done !== (status === '已结束')) return [];
        const searchable = [project.title, phase.title, phase.summary, ...deliverables.map((d) => d.title)];
        if (term && !searchable.some((v) => v.toLowerCase().includes(term))) return [];
        return [{ project, phase, deliverables }];
      }),
    ).sort((a, b) => b.phase.date.localeCompare(a.phase.date));
  }, [projects, projectId, status, query]);

  const history = useMemo(() => {
    if (mode !== 'tasks') return [];
    const term = query.trim().toLowerCase();
    const byId = new Map(projects.map((p) => [p.id, p]));
    return tasks.flatMap((task) => {
      if (!task.done || (projectId !== 'all' && projectId !== task.projectId)) return [];
      const project = byId.get(task.projectId ?? '');
      const phase = project?.milestones.find((m) => m.id === task.milestoneId);
      const path = [project?.title ?? (task.personalTodoLane ? '临时待办' : '未关联项目'), phase && phaseName(phase.title)].filter(Boolean).join(' › ');
      if (![task.title, path].some((v) => v.toLowerCase().includes(term))) return [];
      return [{ task, project, path, date: task.completedAt === null ? '' : isoDateOfTs(task.completedAt), time: task.completedAt ?? -Infinity }];
    }).sort((a, b) => b.time - a.time);
  }, [mode, projects, tasks, projectId, query]);

  const pageCount = Math.max(1, Math.ceil(history.length / PAGE_SIZE));
  const page = Math.min(historyPage, pageCount);
  const visible = history.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function exportArchive() {
    const { tasks, focusSessions, notes, showToast } = useSandglassStore.getState();
    const reports = rows.map(({ project, phase }) => buildProjectPhaseReportMarkdown(project, tasks, focusSessions, phase.id, notes));
    if (await desktopBridge.saveTextFile(`sandglass-archive-${todayIso()}.md`, reports.join('\n\n---\n\n'))) showToast('已导出当前筛选的阶段档案');
  }

  return (
    <>
      {mode === 'phase' && !!rows.length && <PageAction><PageActionButton icon={Download} label="导出档案" onClick={() => void exportArchive()} /></PageAction>}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="档案视图" value={mode} onChange={setMode} options={[{ key: 'phase', label: '阶段档案' }, { key: 'tasks', label: '已完成任务' }]} />
        <Select ariaLabel="筛选项目" value={projectId} onChange={(id) => { setProject(id); setHistoryPage(1); }} className="max-w-[220px]"
          options={[{ value: 'all', label: '全部项目' }, ...projects.map((p) => ({ value: p.id, label: p.title, dot: p.color }))]} />
        {mode === 'phase' && <Segmented label="阶段状态" value={status} onChange={setStatus} options={states.map((key) => ({ key, label: key }))} />}
        <label className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2.5 focus-within:border-[var(--accent)]">
          <Search size={13} className="shrink-0 text-[var(--ink-muted)]" />
          <input type="search" aria-label="搜索档案" value={query} onChange={(e) => { setQuery(e.target.value); setHistoryPage(1); }} placeholder={mode === 'phase' ? '搜索阶段、总结或交付物' : '搜索任务、项目或阶段'} className="w-44 min-w-0 bg-transparent py-1.5 text-xs outline-none" />
        </label>
      </div>
      {mode === 'tasks' ? <section aria-label="已完成任务">
        {!history.length && <EmptyState icon={Archive}>没有符合条件的已完成任务</EmptyState>}
        {visible.map(({ task, project, path, date }, i) => <div key={task.id}>
          {date.slice(0, 7) !== visible[i - 1]?.date.slice(0, 7) && <h2 className="sg-section-title mb-1 mt-4">{date ? `${date.slice(0, 4)} 年 ${Number(date.slice(5, 7))} 月` : '完成日期未记录'}</h2>}
          <button type="button" onClick={() => useSandglassStore.getState().openTaskDialog({ taskId: task.id })}
            className="flex w-full items-center gap-3 border-b border-[var(--hairline)] py-2 text-left hover:bg-[var(--bg-hover)]">
            <time dateTime={date || undefined} className="num shrink-0 text-xs text-[var(--ink-muted)]">{date.slice(5) || '—'}</time>
            <i className="size-2 shrink-0 rounded-full" style={{ background: project?.color ?? 'var(--ink-muted)' }} />
            <span className="min-w-0 flex-1 break-words text-sm">{task.title}<small className="block text-[var(--ink-muted)]">{path}{task.isQuickWin && ' · 计划外'}</small></span>
            <span className="num text-xs text-[var(--ink-muted)]">{task.actualMinutes} 分钟</span>
          </button>
        </div>)}
        {pageCount > 1 && <nav aria-label="已完成任务分页" className="mt-3 flex items-center justify-end gap-3 text-xs text-[var(--ink-muted)]">
          <button type="button" className="sg-link disabled:opacity-40" disabled={page === 1} onClick={() => setHistoryPage(page - 1)}>上一页</button>
          <span className="num">{page} / {pageCount}</span>
          <button type="button" className="sg-link disabled:opacity-40" disabled={page === pageCount} onClick={() => setHistoryPage(page + 1)}>下一页</button>
        </nav>}
      </section> : <>
      {rows.length === 0 && <EmptyState icon={Archive}>{query || projectId !== 'all' || status !== '全部' ? '没有符合筛选条件的阶段档案' : '填写阶段总结或结束阶段后，可在这里查看档案'}</EmptyState>}
      <div>
        {rows.map(({ project, phase, deliverables }, index) => {
          const month = phase.date.slice(0, 7);
          return (
            <div key={project.id + '/' + phase.id}>
              {(index === 0 || rows[index - 1].phase.date.slice(0, 7) !== month) && <h2 className={`sg-section-title mb-1 ${index ? 'mt-5' : ''}`}>{month ? `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月` : '未定日期'}</h2>}
              <article className="border-b border-[var(--hairline)] py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <i className="h-2 w-2 shrink-0 self-center rounded-[var(--radius-dot)]" style={{ background: project.color }} />
                  <h3 className="min-w-0 break-words text-sm font-semibold">{project.title} <span className="font-normal text-[var(--ink-muted)]">›</span> {phaseName(phase.title)}</h3>
                  <span className="sg-chip">{phase.done ? '已结束' : '进行中'}</span>
                  <PhaseReportButton project={project} milestoneId={phase.id} className="sg-link ml-auto inline-flex shrink-0 items-center gap-1 text-xs"><Copy size={12} />复制汇报</PhaseReportButton>
                </div>
                <div className="num my-1 text-xs text-[var(--ink-muted)]">{phase.startDate} – {phase.date}</div>
                {phase.summary && <p className="mb-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--ink-secondary)]">{phase.summary}</p>}
                <ul className="flex flex-wrap gap-1.5">{deliverables.map((d) => (
                  <li key={d.id} className="sg-chip max-w-full" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', background: DELIVERABLE_TONE[d.status].bg, color: DELIVERABLE_TONE[d.status].fg }}>{d.title} · {DELIVERABLE_STATUS_LABEL[d.status]}</li>
                ))}</ul>
              </article>
            </div>
          );
        })}
      </div>
      </>}
    </>
  );
}
