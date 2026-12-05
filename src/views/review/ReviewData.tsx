import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { computeDailyTrend, computeDeepFlowDistribution, computeHeatmap90, computePolarClock, computeWeeklyTelemetry, isManualSession, splitSessionByHour } from '../../domain/telemetry';
import { useSandglassStore } from '../../store/useSandglassStore';
import { formatHoursShort, isoDateOfTs } from '../../utils/date';
import { PixelMeter } from '../../components/PixelMeter';
import { ChartTooltip, TipRow } from '../../components/ChartTooltip';
import { useChartTip } from '../../hooks/useChartTip';
import { useToday } from '../../hooks/useToday';

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const dayTitle = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}月${d}日 ${WEEKDAY[new Date(y, m - 1, d).getDay()]}`;
};
type HeatCell = { date: string; focusMinutes: number; manualMinutes: number; completedTasks: number; level: number };

export function ReviewData() {
  const projects = useSandglassStore((s) => s.projects);
  const tasks = useSandglassStore((s) => s.tasks);
  const focusSessions = useSandglassStore((s) => s.focusSessions);
  const today = useToday();
  const heatTip = useChartTip<HeatCell>();
  const trendTip = useChartTip<{ idx: number }>();
  /** hour = -1 表示悬停在中心「黄金窗」 */
  const polarTip = useChartTip<{ hour: number }>();
  /** 每天各项目的专注分钟（悬停热力图时显示当天投到了哪些项目） */
  const dayProjectMinutes = useMemo(() => {
    const map = new Map<string, Map<string | null, number>>();
    for (const s of focusSessions) {
      const d = isoDateOfTs(s.endedAt);
      const m = map.get(d) ?? new Map<string | null, number>();
      m.set(s.projectId, (m.get(s.projectId) ?? 0) + s.durationMinutes);
      map.set(d, m);
    }
    return map;
  }, [focusSessions]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const weekly = useMemo(() => computeWeeklyTelemetry(tasks, focusSessions, projects, new Date(today + 'T12:00:00')), [focusSessions, projects, tasks, today]);
  const polar = useMemo(() => computePolarClock(focusSessions), [focusSessions]);
  /** 24 小时分布的悬停明细：每个整点的专注轮数与各项目分钟（和分布图同口径：只看实测，跨小时的一轮拆开） */
  const hourStats = useMemo(() => {
    const stats = Array.from({ length: 24 }, () => ({ sessions: 0, projects: new Map<string | null, number>() }));
    for (const s of focusSessions) {
      if (isManualSession(s)) continue;
      for (const { hour, minutes } of splitSessionByHour(s)) {
        stats[hour].sessions += 1;
        stats[hour].projects.set(s.projectId, (stats[hour].projects.get(s.projectId) ?? 0) + minutes);
      }
    }
    return stats;
  }, [focusSessions]);
  const polarTotal = polar.buckets.reduce((acc, b) => acc + b.minutes, 0);
  const trend14 = useMemo(() => computeDailyTrend(tasks, focusSessions, 14, new Date(today + 'T12:00:00')), [focusSessions, tasks, today]);
  const deepFlow = useMemo(() => computeDeepFlowDistribution(focusSessions), [focusSessions]);
  const heatmap91 = useMemo(() => computeHeatmap90(tasks, focusSessions, 91, new Date(today + 'T12:00:00')), [focusSessions, tasks, today]);
  const maxTrendMins = Math.max(60, ...trend14.map((d) => d.focusMinutes));
  const maxTrendTasks = Math.max(3, ...trend14.map((d) => d.completedTasks));

  return (
    <div className="flex flex-col gap-5">
      <div
        className="grid grid-cols-2 gap-y-4 py-1 xl:grid-cols-4"
        style={{ borderBottom: '1px solid var(--hairline)' }}
      >
        {[
          {
            label: '本周累计专注时长',
            val: formatHoursShort(weekly.thisWeekMinutes),
            sub: `${weekly.weekDeltaMinutes >= 0 ? '↑ 较上周同期 +' : '↓ 较上周同期 -'}${formatHoursShort(Math.abs(weekly.weekDeltaMinutes))}${
              weekly.manualThisWeekMinutes > 0 ? ` · 含补记 ${formatHoursShort(weekly.manualThisWeekMinutes)}` : ''
            }`,
            tone: 'var(--accent-ink)',
          },
          {
            label: '任务按时完成率',
            val: weekly.onTimeRate === null ? '—' : `${weekly.onTimeRate}%`,
            sub:
              weekly.currentOverdueCount > 0
                ? `本周完成 ${weekly.completedThisWeek} 项 · 当前逾期 ${weekly.currentOverdueCount} 项`
                : `本周完成 ${weekly.completedThisWeek} 项 · 连续 ${weekly.streakDays} 天`,
            tone: weekly.currentOverdueCount > 0 ? 'var(--danger)' : 'var(--accent-ink)',
          },
          {
            label: '高效专注时段',
            val: polar.peakWindowLabel,
            sub: `深度专注占比 ${deepFlow.deepPercent}% · 最长 ${deepFlow.longestSessionMinutes}m`,
            tone: 'var(--accent-ink)',
          },
          {
            label: '本周分心记录',
            val: `${weekly.distractionsThisWeek} 次`,
            sub: `主要原因：${weekly.topDistractionReason}`,
            tone: 'var(--warning)',
          },
        ].map((kpi, idx) => (
          <motion.div
            key={kpi.label}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: idx * 0.03, duration: 0.16 }}
            className="px-5 pb-4 first:pl-0"
            style={{ borderLeft: idx % 4 === 0 ? undefined : '1px solid var(--hairline)' }}
          >
            <div className="sg-label">{kpi.label}</div>
            <div className="font-mono-num mt-1 text-[26px] tracking-tight" style={{ color: 'var(--ink-primary)' }}>
              {kpi.val}
            </div>
            <div className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: kpi.tone }}>
              {kpi.sub}
            </div>
          </motion.div>
        ))}
      </div>
      {/* Row 1: 24H Polar Clock + 14-Day Dual Trend Wave */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[236px_minmax(0,1fr)]">
        {/* 24h Polar Flow Clock */}
        <div
          className="flex flex-col items-center pt-4"              style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <div className="mb-1 flex w-full items-center justify-between">
            <h2 className="sg-section-title">24 小时专注分布</h2>
            <span className="num text-xs" style={{ color: 'var(--accent-ink)' }}>
              峰值 {String(polar.peakHour).padStart(2, '0')}:00
            </span>
          </div>
          <div ref={polarTip.ref} className="relative" onMouseLeave={polarTip.hide}>
          <svg width="186" height="186" viewBox="0 0 186 186" className="my-1">
            <circle cx="93" cy="93" r="70" fill="none" stroke="var(--hairline)" strokeWidth="1" />
            <circle cx="93" cy="93" r="46" fill="none" stroke="var(--hairline)" strokeWidth="1" strokeDasharray="3 3" />
            {polar.buckets.map((b) => {
              if (b.ratio <= 0.02) return null;
              const a0 = ((b.hour / 24) * 360 - 90) * (Math.PI / 180);
              const a1 = (((b.hour + 1) / 24) * 360 - 90) * (Math.PI / 180);
              const r = 26 + b.ratio * 44;
              const x1 = 93 + Math.cos(a0) * r;
              const y1 = 93 + Math.sin(a0) * r;
              const x2 = 93 + Math.cos(a1) * r;
              const y2 = 93 + Math.sin(a1) * r;
              return (
                <path
                  key={b.hour}
                  d={`M93 93 L${x1.toFixed(1)} ${y1.toFixed(1)} A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`}
                  fill="var(--accent)"
                  fillOpacity={0.22 + b.ratio * 0.68}
                />
              );
            })}
            {/* 悬停热区：每个整点一整片扇形（含没有记录的时段），比可见扇形更好指 */}
            {Array.from({ length: 24 }, (_, hour) => {
              const a0 = ((hour / 24) * 360 - 90) * (Math.PI / 180);
              const a1 = (((hour + 1) / 24) * 360 - 90) * (Math.PI / 180);
              const on = polarTip.tip?.data.hour === hour;
              return (
                <path
                  key={`hit-${hour}`}
                  d={`M93 93 L${(93 + Math.cos(a0) * 72).toFixed(1)} ${(93 + Math.sin(a0) * 72).toFixed(1)} A72 72 0 0 1 ${(93 + Math.cos(a1) * 72).toFixed(1)} ${(93 + Math.sin(a1) * 72).toFixed(1)} Z`}
                  fill={on ? 'var(--ink-primary)' : 'transparent'}
                  fillOpacity={on ? 0.08 : 0}
                  stroke={on ? 'var(--ink-primary)' : 'none'}
                  strokeOpacity={0.35}
                  onMouseMove={(e) => polarTip.show(e, { hour })}
                />
              );
            })}
            <circle
              cx="93"
              cy="93"
              r="24"
              fill="var(--bg-surface)"
              stroke={polarTip.tip?.data.hour === -1 ? 'var(--accent)' : 'none'}
              onMouseMove={(e) => polarTip.show(e, { hour: -1 })}
              style={{ cursor: 'default' }}
            />
            <text x="93" y="90" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--ink-primary)" pointerEvents="none">
              黄金窗
            </text>
            <text x="93" y="105" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--accent-ink)" pointerEvents="none">
              {String(polar.peakHour).padStart(2, '0')}h
            </text>
            <text x="93" y="14" textAnchor="middle" fontSize="11" fill="var(--ink-muted)">00</text>
            <text x="174" y="97" textAnchor="middle" fontSize="11" fill="var(--ink-muted)">06</text>
            <text x="93" y="180" textAnchor="middle" fontSize="11" fill="var(--ink-muted)">12</text>
            <text x="12" y="97" textAnchor="middle" fontSize="11" fill="var(--ink-muted)">18</text>
          </svg>
          {polarTip.tip && (() => {
            const hh = (n: number) => `${String(n % 24).padStart(2, '0')}:00`;
            if (polarTip.tip.data.hour === -1) {
              const win = polar.buckets[polar.peakHour].minutes + polar.buckets[(polar.peakHour + 1) % 24].minutes;
              return (
                <ChartTooltip x={polarTip.tip.x} y={polarTip.tip.y} containerWidth={polarTip.tip.w} title={`黄金窗 ${polar.peakWindowLabel}`}>
                  {win === 0 ? (
                    <span style={{ color: 'var(--ink-muted)' }}>专注记录还不够，多积累几天就会出现</span>
                  ) : (
                    <>
                      <TipRow label="累计专注" value={formatHoursShort(win)} />
                      <TipRow label="占全部专注" value={`${Math.round((win / Math.max(1, polarTotal)) * 100)}%`} />
                      <span className="pt-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        连续两小时里专注最多的时段，适合安排最难的任务
                      </span>
                    </>
                  )}
                </ChartTooltip>
              );
            }
            const hour = polarTip.tip.data.hour;
            const b = polar.buckets[hour];
            const st = hourStats[hour];
            return (
              <ChartTooltip x={polarTip.tip.x} y={polarTip.tip.y} containerWidth={polarTip.tip.w} title={`${hh(hour)}–${hh(hour + 1)}`}>
                {b.minutes === 0 ? (
                  <span style={{ color: 'var(--ink-muted)' }}>这个时段还没有专注记录</span>
                ) : (
                  <>
                    <TipRow label="累计专注" value={formatHoursShort(b.minutes)} />
                    <TipRow label="专注轮数" value={`${st.sessions} 轮`} />
                    <TipRow label="占全部专注" value={`${Math.round((b.minutes / Math.max(1, polarTotal)) * 100)}%`} />
                    {[...st.projects.entries()]
                      .sort((x, y) => y[1] - x[1])
                      .slice(0, 3)
                      .map(([pid, mins]) => {
                        const proj = pid ? projectById.get(pid) : undefined;
                        return (
                          <TipRow
                            key={pid ?? 'free'}
                            label={proj?.title ?? '自由专注'}
                            value={formatHoursShort(mins)}
                            color={proj?.color ?? 'var(--hairline-strong)'}
                          />
                        );
                      })}
                  </>
                )}
              </ChartTooltip>
            );
          })()}
          </div>
        </div>

        {/* 14-Day Focus Minutes vs Completed Tasks Trend (with Y-axis + task line/dots!) */}
        <div
          className="pt-4"              style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="sg-section-title">近 14 天投入与产出</h2>
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              柱 = 专注分钟 · 点 = 完成任务
            </span>
          </div>
          <div className="grid grid-cols-[34px_minmax(0,1fr)] items-end gap-2">
            <div className="num flex h-[134px] flex-col justify-between pb-5 text-right text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              <span>{maxTrendMins}m</span>
              <span>{Math.round(maxTrendMins / 2)}m</span>
              <span>0m</span>
            </div>
            <div ref={trendTip.ref} className="relative h-[134px]" onMouseLeave={trendTip.hide}>
              <svg viewBox="0 0 420 112" preserveAspectRatio="none" className="h-[112px] w-full overflow-visible">
                {trendTip.tip && (
                  <rect
                    x={trendTip.tip.data.idx * 30}
                    y="0"
                    width="30"
                    height="112"
                    fill="var(--badge-bg)"
                  />
                )}
                <line x1="0" y1="0" x2="420" y2="0" stroke="var(--hairline)" strokeDasharray="3 3" />
                <line x1="0" y1="56" x2="420" y2="56" stroke="var(--hairline)" strokeDasharray="3 3" />
                <line x1="0" y1="112" x2="420" y2="112" stroke="var(--hairline)" />
                {trend14.map((pt, idx) => {
                  const x = idx * 30 + 7;
                  const h = Math.max(4, (pt.focusMinutes / maxTrendMins) * 102);
                  const isToday = idx === trend14.length - 1;
                  return (
                    <rect
                      key={pt.date}
                      x={x}
                      y={112 - h}
                      width="16"
                      height={h}
                      rx="4"
                      fill={isToday || trendTip.tip?.data.idx === idx ? 'var(--accent)' : 'var(--heat-2)'}
                    />
                  );
                })}
                {/* Completed task polyline + dots */}
                <polyline
                  fill="none"
                  stroke="var(--ink-primary)"
                  strokeWidth="1.8"
                  strokeOpacity="0.65"
                  points={trend14
                    .map((pt, idx) => {
                      const cx = idx * 30 + 15;
                      const cy = 104 - (pt.completedTasks / maxTrendTasks) * 90;
                      return `${cx},${cy.toFixed(1)}`;
                    })
                    .join(' ')}
                />
                {trend14.map((pt, idx) => {
                  const cx = idx * 30 + 15;
                  const cy = 104 - (pt.completedTasks / maxTrendTasks) * 90;
                  return (
                    <circle
                      key={`dot-${pt.date}`}
                      cx={cx}
                      cy={cy}
                      r={pt.completedTasks > 0 ? 3.5 : 2}
                      fill={pt.completedTasks > 0 ? 'var(--ink-primary)' : 'var(--bg-surface)'}
                      stroke="var(--ink-primary)"
                      strokeWidth="1.5"
                    />
                  );
                })}
                {/* 悬停热区：整列都能触发，不必精确指到柱子或圆点 */}
                {trend14.map((pt, idx) => (
                  <rect
                    key={`hit-${pt.date}`}
                    x={idx * 30}
                    y="0"
                    width="30"
                    height="112"
                    fill="transparent"
                    onMouseMove={(e) => trendTip.show(e, { idx })}
                  />
                ))}
              </svg>
              {trendTip.tip && trend14[trendTip.tip.data.idx] && (
                <ChartTooltip
                  x={trendTip.tip.x}
                  y={trendTip.tip.y}
                  containerWidth={trendTip.tip.w}
                  title={dayTitle(trend14[trendTip.tip.data.idx].date)}
                >
                  <TipRow label="专注" value={formatHoursShort(trend14[trendTip.tip.data.idx].focusMinutes)} color="var(--heat-2)" />
                  {trend14[trendTip.tip.data.idx].manualMinutes > 0 && (
                    <TipRow label="其中补记" value={formatHoursShort(trend14[trendTip.tip.data.idx].manualMinutes)} />
                  )}
                  <TipRow label="完成任务" value={`${trend14[trendTip.tip.data.idx].completedTasks} 项`} color="var(--ink-primary)" />
                </ChartTooltip>
              )}
              <div className="num mt-1.5 flex justify-between text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                <span>{trend14[0]?.label}</span>
                <span>{trend14[4]?.label}</span>
                <span>{trend14[9]?.label}</span>
                <span>{trend14[13]?.label}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: 90-Day Sand Heatmap + Deep Flow Ratio */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.35fr)_minmax(210px,0.75fr)]">
        <div
          className="pt-4"              style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="sg-section-title">近 13 周专注热力图</h2>
            <span className="num text-xs" style={{ color: 'var(--ink-muted)' }}>
              91 天 · 连续记录 {weekly.streakDays} 天
            </span>
          </div>
          <div ref={heatTip.ref} className="relative grid grid-cols-[18px_minmax(0,1fr)] gap-1.5" onMouseLeave={heatTip.hide}>
            <div className="flex flex-col justify-between py-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              <span>一</span>
              <span>四</span>
              <span>日</span>
            </div>
            <div className="grid grid-flow-col grid-rows-7 gap-1">
              {heatmap91.map((cell) => (
                <button
                  key={cell.date}
                  type="button"
                  onMouseMove={(e) => heatTip.show(e, cell)}
                  onFocus={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    heatTip.show({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 } as React.MouseEvent, cell);
                  }}
                  onBlur={heatTip.hide}
                  className="aspect-square rounded-[var(--radius-sm)] transition-transform hover:scale-125"
                  style={{
                    background: `var(--heat-${cell.level})`,
                    outline: heatTip.tip?.data.date === cell.date ? '1.5px solid var(--ink-primary)' : undefined,
                    outlineOffset: 1,
                  }}
                  aria-label={`${cell.date} 专注 ${cell.focusMinutes} 分钟`}
                />
              ))}
            </div>
            {heatTip.tip && (
              <ChartTooltip
                x={heatTip.tip.x}
                y={heatTip.tip.y}
                containerWidth={heatTip.tip.w}
                title={dayTitle(heatTip.tip.data.date)}
              >
                {heatTip.tip.data.focusMinutes === 0 && heatTip.tip.data.completedTasks === 0 ? (
                  <span style={{ color: 'var(--ink-muted)' }}>这天没有记录</span>
                ) : (
                  <>
                    <TipRow label="专注" value={formatHoursShort(heatTip.tip.data.focusMinutes)} />
                    {heatTip.tip.data.manualMinutes > 0 && (
                      <TipRow label="其中补记" value={formatHoursShort(heatTip.tip.data.manualMinutes)} />
                    )}
                    <TipRow label="完成任务" value={`${heatTip.tip.data.completedTasks} 项`} />
                    {[...(dayProjectMinutes.get(heatTip.tip.data.date)?.entries() ?? [])]
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 4)
                      .map(([pid, mins]) => {
                        const proj = pid ? projectById.get(pid) : undefined;
                        return (
                          <TipRow
                            key={pid ?? 'free'}
                            label={proj?.title ?? '自由专注'}
                            value={formatHoursShort(mins)}
                            color={proj?.color ?? 'var(--hairline-strong)'}
                          />
                        );
                      })}
                  </>
                )}
              </ChartTooltip>
            )}
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            <span>少</span>
            {[0, 1, 2, 3, 4].map((lvl) => (
              <span
                key={lvl}
                className="h-2.5 w-2.5 rounded-[var(--radius-dot)]"
                style={{ background: `var(--heat-${lvl})` }}
              />
            ))}
            <span>多</span>
          </div>
        </div>

        {/* Deep Flow Distribution */}
        <div
          className="flex flex-col pt-4" style={{ borderTop: '1px solid var(--hairline)' }}
        >
          <div>
            <h2 className="sg-section-title">专注深度分布</h2>
            <p className="font-mono-num mt-0.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              均值 {deepFlow.averageSessionMinutes}m · 最长 {deepFlow.longestSessionMinutes}m
            </p>
          </div>
          <div className="mt-4 flex flex-col gap-3 text-xs">
            {[
              { label: '深度专注 (≥30m)', count: deepFlow.deepCount, color: 'var(--accent)' },
              { label: '标准番茄 (15-29m)', count: deepFlow.standardCount, color: 'var(--heat-2)' },
              { label: '短时段 (<15m)', count: deepFlow.fragmentCount, color: 'var(--heat-1)' },
            ].map((row) => {
              // 和三档计数同口径：只算实测的轮数，补记不在里面
              const total = Math.max(1, deepFlow.deepCount + deepFlow.standardCount + deepFlow.fragmentCount);
              const pct = Math.round((row.count / total) * 100);
              return (
                <div key={row.label}>
                  <div className="mb-1.5 flex justify-between font-medium">
                    <span>{row.label}</span>
                    <span className="font-mono-num" style={{ color: 'var(--ink-muted)' }}>
                      {row.count} ({pct}%)
                    </span>
                  </div>
                  <PixelMeter blocks={16} height={7} value={pct} color={row.color} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
