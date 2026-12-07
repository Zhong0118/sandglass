import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, Eye, EyeOff, NotebookText, CalendarX2 } from 'lucide-react';
import { desktopBridge } from '../platform/desktop';
import { useSandglassStore } from '../store/useSandglassStore';
import { formatHoursShort, shiftIso } from '../utils/date';
import { computeWeeklyReport, gradeDaysText, weekStartOf, weeklyReportMarkdown } from '../utils/weeklyReport';
import { useToday } from '../hooks/useToday';
import { needsFollowUp } from '../domain/projectStatus';
import { EmptyState } from './EmptyState';

/** 复盘页签下方：按自然周生成周报 Markdown（可翻到前几周） */
export function WeeklyReportPanel() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const focusSessions = useSandglassStore((s) => s.focusSessions);
  const notes = useSandglassStore((s) => s.notes);
  const dailyReviews = useSandglassStore((s) => s.dailyReviews);
  const dayGrades = useSandglassStore((s) => s.dayGrades);
  const showToast = useSandglassStore((s) => s.showToast);
  const today = useToday();
  const thisWeek = weekStartOf(today);
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [preview, setPreview] = useState(false);

  const report = useMemo(
    () => computeWeeklyReport({ projects, tasks, focusSessions, notes, dailyReviews, dayGrades }, weekStart, today),
    [dailyReviews, dayGrades, focusSessions, notes, projects, tasks, today, weekStart],
  );
  const markdown = useMemo(() => weeklyReportMarkdown(report), [report]);
  const isThisWeek = weekStart === thisWeek;
  const delta = report.focusMinutes - report.prevFocusMinutes;
  const maxMinutes = Math.max(1, ...report.projects.map((p) => p.minutes));

  const fileName = `sandglass-weekly-${report.weekStart}.md`;
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      showToast(`已复制第 ${report.weekNumber} 周周报 Markdown`);
    } catch {
      const saved = await desktopBridge.saveTextFile(fileName, markdown);
      if (saved) showToast(`已保存周报：${saved}`);
    }
  };
  const handleSave = async () => {
    const saved = await desktopBridge.saveTextFile(fileName, markdown);
    if (saved) showToast(`已保存周报：${saved}`);
  };

  const quietBtn =
    'flex h-8 items-center justify-center gap-1.5 rounded-[var(--radius-btn)] px-3 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]';

  return (
    <section className="pt-4" style={{ borderTop: '1px solid var(--hairline)' }}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="sg-section-title flex items-center gap-1.5">
          <NotebookText size={15} style={{ color: 'var(--ink-muted)' }} />
          周报
        </h2>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="上一周"
            onClick={() => setWeekStart((w) => shiftIso(w, -7))}
            className="rounded-[var(--radius-sm)] p-1 hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <ChevronLeft size={14} />
          </button>
          <span className="num min-w-[116px] text-center text-[11.5px]" style={{ color: 'var(--ink-secondary)' }}>
            {isThisWeek ? '本周' : weekStart === shiftIso(thisWeek, -7) ? '上周' : `第 ${report.weekNumber} 周`} ·{' '}
            {report.weekStart.slice(5)} ~ {report.weekEnd.slice(5)}
          </span>
          <button
            type="button"
            aria-label="下一周"
            disabled={isThisWeek}
            onClick={() => setWeekStart((w) => shiftIso(w, 7))}
            className="rounded-[var(--radius-sm)] p-1 hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:hover:bg-transparent"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-3 gap-2">
        {[
          {
            label: '专注',
            value: formatHoursShort(report.focusMinutes),
            sub: [
              report.manualMinutes > 0 ? `含补记 ${formatHoursShort(report.manualMinutes)}` : '',
              report.prevFocusMinutes === 0 ? '上周无记录' : `比上周 ${delta >= 0 ? '+' : '−'}${formatHoursShort(Math.abs(delta))}`,
            ].filter(Boolean).join('\n'),
          },
          {
            label: '完成',
            value: `${report.completedCount} 项`,
            sub: report.onTimeRate === null ? '无截止日' : `按时 ${report.onTimeRate}%`,
          },
          {
            label: '活跃',
            value: `${report.activeDays}/7 天`,
            sub: [`复盘 ${report.reviewDays} 天`, report.gradeDays.length ? `评级 ${gradeDaysText(report)}` : ''].filter(Boolean).join('\n'),
          },
        ].map((k) => (
          <div key={k.label} className="rounded-[var(--radius-md)] px-2.5 py-2" style={{ background: 'var(--badge-bg)' }}>
            <div className="sg-label">{k.label}</div>
            <div className="num text-base font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {k.value}
            </div>
            <div className="whitespace-pre-line text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              {k.sub}
            </div>
          </div>
        ))}
      </div>

      {report.projects.length > 0 ? (
        <div className="mb-3 flex flex-col gap-1.5">
          {/* 前 5 个按投入排；阻塞的项目即使投入为 0 也列出来 */}
          {report.projects.filter((s, i) => i < 5 || s.blockedReason).map((s) => (
            <div key={s.project.id} className="flex items-center gap-2 text-xs">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.project.color }} />
              <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--ink-primary)' }}>
                {s.project.title}
                {s.blockedReason && (
                  <span className="ml-1.5 text-[11px]" style={{ color: s.project.blockedFollowUpDate && !needsFollowUp(s.project.blockedFollowUpDate, today) ? 'var(--ink-muted)' : 'var(--danger)' }} title={s.blockedReason}>
                    阻塞 · {s.blockedReason}
                  </span>
                )}
              </span>
              <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full" style={{ background: 'var(--badge-bg)' }}>
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${(s.minutes / maxMinutes) * 100}%`, background: s.project.color }}
                />
              </span>
              <span className="num w-12 shrink-0 text-right text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                {formatHoursShort(s.minutes)} · {s.completed.length}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState icon={CalendarX2} className="mb-3 py-1">
          这一周没有专注记录或完成的任务
        </EmptyState>
      )}

      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-btn)] text-xs font-semibold"
          style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
        >
          <Copy size={13} />
          复制周报 Markdown
        </button>
        <button type="button" onClick={() => void handleSave()} className={quietBtn} style={{ color: 'var(--ink-secondary)' }} aria-label="保存为 .md 文件">
          <Download size={13} />
        </button>
        <button
          type="button"
          onClick={() => setPreview((v) => !v)}
          className={quietBtn}
          style={{ color: 'var(--ink-secondary)' }}
          aria-pressed={preview}
          aria-label={preview ? '收起预览' : '预览周报'}
        >
          {preview ? <EyeOff size={13} /> : <Eye size={13} />}
          {preview ? '收起' : '预览'}
        </button>
      </div>

      {preview && (
        <pre
          className="mt-3 max-h-[360px] overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] p-3 text-[11.5px] leading-relaxed"
          style={{ background: 'var(--bg-surface)', border: '1px solid var(--hairline)', color: 'var(--ink-secondary)', fontFamily: 'inherit' }}
        >
          {markdown}
        </pre>
      )}
    </section>
  );
}
