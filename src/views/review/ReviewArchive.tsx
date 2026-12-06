import { useMemo } from 'react';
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
import { todayIso } from '../../utils/date';
import { PhaseReportButton } from '../../components/PhaseReportButton';

const states = ['全部', '进行中', '已结束'] as const;

export function ReviewArchive() {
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

  async function exportArchive() {
    const { tasks, focusSessions, notes, showToast } = useSandglassStore.getState();
    const reports = rows.map(({ project, phase }) => buildProjectPhaseReportMarkdown(project, tasks, focusSessions, phase.id, notes));
    if (await desktopBridge.saveTextFile(`sandglass-archive-${todayIso()}.md`, reports.join('\n\n---\n\n'))) showToast('已导出当前筛选的阶段档案');
  }

  return (
    <>
      {!!rows.length && <PageAction><PageActionButton icon={Download} label="导出档案" onClick={() => void exportArchive()} /></PageAction>}
      <div className="flex flex-wrap items-center gap-2">
        <Select ariaLabel="筛选项目" value={projectId} onChange={setProject} className="max-w-[220px]"
          options={[{ value: 'all', label: '全部项目' }, ...projects.map((p) => ({ value: p.id, label: p.title, dot: p.color }))]} />
        <div role="group" aria-label="阶段状态" className="flex rounded-[var(--radius-md)] bg-[var(--badge-bg)] p-0.5">
          {states.map((s) => <button type="button" key={s} onClick={() => setStatus(s)} aria-pressed={status === s}
            className={`rounded-[var(--radius-sm)] px-2.5 py-1 text-xs ${status === s ? 'bg-[var(--bg-elevated)] font-semibold text-[var(--accent-ink)]' : 'text-[var(--ink-secondary)]'}`}>{s}</button>)}
        </div>
        <label className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--bg-elevated)] px-2.5 focus-within:border-[var(--accent)]">
          <Search size={13} className="shrink-0 text-[var(--ink-muted)]" />
          <input type="search" aria-label="搜索档案" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索阶段、总结或交付物" className="w-44 min-w-0 bg-transparent py-1.5 text-xs outline-none" />
        </label>
      </div>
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
    </>
  );
}
