import { Copy, Download } from 'lucide-react';
import { PageAction, PageStatus } from '../../components/PageHeaderSlots';
import { WeeklyReportPanel } from '../../components/WeeklyReportPanel';
import { dailyLayer } from '../../domain/dailyLayer';
import { MOTIFS } from '../../domain/motifs';
import { useToday } from '../../hooks/useToday';
import { useTodayStats } from '../../hooks/useTodayStats';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { buildMarkdownDailyReport, renderDailyArtifactPng } from '../../utils/artifactExport';
import { formatFriendlyDate } from '../../utils/date';
import { ReviewExportMenu } from './ReviewExportMenu';
import { GradeBadge, GradeTerms, REST_NOTE } from '../../components/Grade';

const fields = [
  { key: 'winNote', label: '收获', placeholder: '今天推进了什么？' },
  { key: 'blockerNote', label: '卡点', placeholder: '哪一步卡住了？' },
  { key: 'nextStepNote', label: '明天第一步', placeholder: '明天准备从哪一步开始？' },
] as const;

export function ReviewDay() {
  const today = useToday();
  const stats = useTodayStats();
  const projects = useSandglassStore((s) => s.projects);
  const settings = useSandglassStore((s) => s.settings);
  const review = useSandglassStore((s) => s.dailyReviews.find((r) => r.date === today));
  const upsert = useSandglassStore((s) => s.upsertDailyReview);
  const toast = useSandglassStore((s) => s.showToast);
  const motif = MOTIFS[settings.motif];
  const card = dailyLayer(stats, projects, settings.dailyGoalHours);

  async function exportPng() {
    const png = renderDailyArtifactPng(card, settings.motif);
    if (png && await desktopBridge.savePngDataUrl(`sandglass-${today}.png`, png)) toast(`已导出${motif.artifactTitle}卡`);
  }
  async function copyMarkdown() {
    const md = buildMarkdownDailyReport(stats, projects, review, settings.motif);
    try {
      await navigator.clipboard.writeText(md);
      toast('已复制今日 Markdown 日报到剪贴板');
    } catch {
      if (await desktopBridge.saveTextFile(`sandglass-report-${today}.md`, md)) toast('已保存 Markdown 日报');
    }
  }

  return (
    <>
      <PageStatus>{formatFriendlyDate(today)}</PageStatus>
      <PageAction><ReviewExportMenu items={[
        { icon: Download, label: `导出${motif.artifactTitle}卡（PNG）`, run: () => void exportPng() },
        { icon: Copy, label: '复制今日日报（Markdown）', run: () => void copyMarkdown() },
      ]} /></PageAction>
      <div className="@container">
        <div className="grid items-start gap-4 @min-[640px]:grid-cols-[minmax(0,1fr)_minmax(270px,32%)]">
          <section className="sg-l1 min-w-0 p-5" aria-label="晚间复盘">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="sg-section-title">晚间复盘</h2>
              <span className="text-xs text-[var(--ink-muted)]">自动保存</span>
            </div>
            <div className="grid gap-4">
              {fields.map(({ key, label, placeholder }) => (
                <div key={key} className="min-w-0">
                  <label htmlFor={`review-${key}`} className="sg-label mb-1.5 block">{label}</label>
                  <span className="grid rounded-[var(--radius-md)] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]">
                    <span aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-pre-wrap [overflow-wrap:anywhere] px-3 py-2 text-[13px] leading-relaxed">{(review?.[key] ?? '') + ' '}</span>
                    <textarea id={`review-${key}`} rows={2} value={review?.[key] ?? ''} onChange={(e) => void upsert(today, { [key]: e.target.value })}
                      placeholder={placeholder} className="col-start-1 row-start-1 min-w-0 resize-none overflow-hidden bg-transparent px-3 py-2 text-[13px] leading-relaxed text-[var(--ink-primary)] outline-none" />
                  </span>
                </div>
              ))}
            </div>
          </section>
          <aside aria-label={motif.artifactTitle} className="min-w-0 rounded-[var(--radius-lg)] bg-[var(--bg-chamber)] px-5 py-4 text-[var(--ink-on-dark)] shadow-[var(--shadow-chamber)]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="sg-display text-lg">{motif.artifactTitle}</h2>
              <span className="font-mono-num text-[11px] text-[var(--ink-on-dark-accent)]">{today}</span>
            </div>
            <div className="mb-4 mt-3">
              <div className="mb-3 flex items-center gap-2 text-xs text-[var(--ink-on-dark-accent)]">
                <GradeBadge g={card.grade} onDark size="lg" />
                <span>推进评级{card.grade.grade && ` · ${card.grade.score} 分`}</span>
              </div>
              {card.grade.grade ? <GradeTerms g={card.grade} onDark /> : <p className="text-[11.5px] leading-relaxed text-[var(--ink-on-dark-muted)]">{REST_NOTE}</p>}
            </div>
            <p className="sg-display mb-4 break-words text-[15px] leading-relaxed">{card.summary}</p>
            <div className="flex items-baseline justify-between text-xs text-[var(--ink-on-dark-muted)]"><span>今日投入</span><span className="num">目标 {card.goalMinutes} 分钟</span></div>
            <div className="my-2 flex h-3 overflow-hidden rounded-[var(--radius-sm)] bg-[color-mix(in_srgb,var(--ink-on-dark)_12%,transparent)]" aria-hidden="true">
              {card.strata.map((s) => <span key={s.projectId ?? 'general'} style={{ width: `${s.width * 100}%`, background: s.color }} />)}
            </div>
            <div className="mb-3 grid gap-1 text-[11.5px] text-[var(--ink-on-dark-muted)]">
              {card.strata.map((s) => (
                <div key={s.projectId ?? 'general'} className="flex items-baseline gap-1.5">
                  <i className="h-2 w-2 shrink-0 self-center rounded-[var(--radius-dot)]" style={{ background: s.color }} />
                  <span className="min-w-0 break-words">{s.label}</span><span className="num ml-auto shrink-0">{s.minutes} 分钟</span>
                </div>
              ))}
            </div>
            <dl>{card.metrics.map(({ label, value, detail }) => (
              <div key={label} className="grid grid-cols-[auto_1fr] items-baseline border-t border-[color-mix(in_srgb,var(--ink-on-dark)_15%,transparent)] py-2">
                <dt className="text-xs text-[var(--ink-on-dark-muted)]">{label}</dt>
                <dd className="font-mono-num text-right text-base font-semibold">{value}</dd>
                {detail && <dd className="col-span-2 mt-1 break-words text-right text-[11.5px] text-[var(--ink-on-dark-muted)]">{detail}</dd>}
              </div>
            ))}</dl>
          </aside>
        </div>
      </div>
      <WeeklyReportPanel />
    </>
  );
}
