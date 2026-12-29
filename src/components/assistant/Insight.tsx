import { scopeMode } from '../../domain/assistant/scope';
import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CalendarClock, ChartNoAxesColumn, ChevronDown, Clock3, Copy, RefreshCw, Sparkles } from 'lucide-react';
import { periods, rangeTitle, reportFor, type Query, type Report } from '../../assistant/insights';
import type { Entry } from '../../assistant/evidence';
import { useAssistant, type Scope } from '../../assistant/state';
import type { ModelConfig } from '../../platform/assistantModel';
import { loadDevice, useDevice, type DeviceDay } from '../../platform/screenTime';
import { useSandglassStore } from '../../store/useSandglassStore';
import { TimePlot } from '../../views/screenTime/TimePlot';
import { duration } from '../../views/screenTime/model';

const names = { tasks: '任务', deliveries: '交付物', due: '到期事项', deadlines: '工作台', screen: '屏幕时间', focus: '专注记录', completed: '任务完成时间', confirmed: '交付确认时间', notes: '新建笔记' };

export type Analysis = { config: ModelConfig; run: (summary: string) => void };

export function Insight({ query, scope, analysis, walk }: { query: Query; scope: Scope; analysis?: Analysis; walk?: (at: number, list: Entry[]) => void }) {
  const projects = useSandglassStore(s => s.projects);
  const tasks = useSandglassStore(s => s.tasks);
  const notes = useSandglassStore(s => s.notes);
  const dueItems = useSandglassStore(s => s.dueItems);
  const focusSessions = useSandglassStore(s => s.focusSessions);
  const reportEnd = useSandglassStore(s => s.settings.weeklyReportEndDay);
  const screen = query.kind === 'screen' && scopeMode(scope) === 'all' && !query.projectIds;
  const endDay = screen ? 0 : reportEnd;
  const { dates, previous } = useMemo(() => periods(query, endDay), [query, endDay]);
  const [refresh, reload] = useState(0);
  const prefs = useDevice(s => s.prefs);
  const revision = useDevice(s => s.revision);
  const nativeError = useDevice(s => s.nativeError);
  const [loaded, setLoaded] = useState<{ prefs: typeof prefs; revision: number; refresh: number; dates: string[]; days?: DeviceDay[] }>();
  const [expanded, show] = useState(false);
  const enabled = screen && prefs.enabled && prefs.screen;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const tag = { prefs, revision, refresh, dates };
    const onlyScreen = { ...prefs, keys: false, clicks: false, keymap: false, scroll: false, travel: false };
    // 原生接口每次最多读取一个月，缺少同期数据时仍显示本期。
    void Promise.all([loadDevice(dates, onlyScreen), query.rolling ? [] : loadDevice(previous, onlyScreen).catch(() => [])])
      .then(([days, prior]) => { if (live) setLoaded({ ...tag, days: [...prior, ...days] }); })
      .catch(() => { if (live) setLoaded(tag); });
    return () => { live = false; };
  }, [enabled, dates, previous, prefs, revision, refresh, query.rolling]);
  const current = enabled && loaded?.prefs === prefs && loaded.revision === revision && loaded.refresh === refresh && loaded.dates === dates ? loaded : undefined;
  const report: Report = useMemo(() => {
    if (screen && !enabled) return { title: '屏幕时间尚未开启', detail: '可以在屏幕时间里开启记录。开启前的时长无法补算。', rows: [] };
    if (screen && !current) return { title: '正在读取屏幕时间…', detail: '', rows: [] };
    if (screen && !current?.days) return { title: '暂时读不到屏幕时间', detail: '请稍后重试。', rows: [] };
    return reportFor({ projects, tasks, focusSessions, dueItems, notes }, scope, query, endDay, current?.days);
  }, [screen, enabled, current, projects, tasks, focusSessions, dueItems, notes, scope, query, endDay]);
  const store = useSandglassStore.getState;
  const range = rangeTitle(query, dates);
  const summary = report.summary && range + ' · ' + Object.entries(report.summary).map(([key, value]) => key + ' ' + value).join(' · ');
  const [column, setColumn] = useState<number>();
  const Icon = screen ? ChartNoAxesColumn : query.kind === 'focus' ? Clock3 : CalendarClock;
  // 每一行都是一条原记录，和查证的依据一样逐条看。屏幕时间按应用汇总，仍打开屏幕时间页。
  const records = report.rows.filter(r => r.id && r.kind);
  const list: Entry[] = records.map((r, i) => ({ number: i + 1, source: { kind: r.kind === 'delivery' ? 'deliverable' : r.kind!, id: r.id!, projectId: r.project,
    label: r.label, detail: [r.value, r.meta].filter(Boolean).join(' · ') } }));
  function open(row?: Report['rows'][number]) {
    const s = store();
    useAssistant.getState().hide(true);
    if (screen) {
      useDevice.setState({ range: { date: query.date, scope: query.unit, app: row?.label } });
      s.jumpTo('screen');
    } else if (query.kind === 'due') s.jumpTo('due');
    else if (query.kind === 'tasks') s.jumpTo('tasks');
    else if (query.kind === 'notes') s.jumpTo('notes');
    else if (query.kind === 'deliveries') {
      const ids = scope.projects.length ? scope.projects.filter(id => !query.projectIds || query.projectIds.includes(id)) : query.projectIds;
      if (ids?.length === 1) s.openProject(ids[0], scope.phaseId, 'milestones');
      else s.jumpTo('projects');
    }
    else if (query.kind === 'deadlines') s.jumpTo('calendar');
    else { s.setReviewTab('day'); s.openReview(query.unit, query.date); s.jumpTo('telemetry'); }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText([range, report.title, report.detail, ...report.rows.map(r => [r.label, r.meta, r.value].filter(Boolean).join(' · '))].join('\n'));
      store().showToast('已复制汇总');
    } catch { store().showToast('无法写入剪贴板，请选中文字复制'); }
  };
  return <div className="as-report">
    <p className="as-lead">{report.title}</p>
    {report.detail && <p>{report.detail}</p>}
    <div className="as-origin">
      <button disabled={report.unavailable} onClick={() => open()}><Icon size={14}/>{names[query.kind]}<ArrowUpRight size={12}/></button>
      <span>{range}{enabled && prefs.paused && ' · 已暂停'}</span>
      {enabled && <button aria-label="刷新屏幕时间" onClick={() => reload(n => n + 1)}><RefreshCw size={13}/></button>}
    </div>
    {enabled && nativeError && <p>{nativeError}</p>}
    {screen && !enabled && <button className="as-action" onClick={() => open()}>打开屏幕时间<ArrowUpRight size={13}/></button>}
    {report.bars && <div className="as-time-plot" aria-label={screen ? '屏幕时间分布' : '专注时间分布'}>
      <TimePlot data={{ bins: report.bars, dates }} scope={query.unit} values={report.bars.map(b => b.seconds)}
        chart="bars" format={duration} selected={column} pick={i => setColumn(i === column ? undefined : i)}
        selectedText={column !== undefined && report.bars[column] ? duration(report.bars[column].seconds) : undefined} />
    </div>}
    {report.rows.slice(0, expanded ? undefined : 5).map((r, i) => {
      const linked = r.id || (screen && !query.rolling);
      const content = <><span className="truncate" title={r.label}>{r.label}{r.meta && <small className="block truncate" title={r.meta}>{r.meta}</small>}</span>{r.size !== undefined && <i><b style={{ width: 100 * r.size / (report.rows[0]?.size || 1) + '%' }}/></i>}
        <small>{r.value}</small>{linked && <ArrowUpRight size={13}/>}</>;
      return linked ? <button key={i} className="as-stat" onClick={() => { const at = records.indexOf(r); if (at >= 0 && walk) walk(at, list); else open(r); }}>{content}</button> : <div className="as-stat" key={i}>{content}</div>;
    })}
    <div className="as-response-actions">
      {walk && list.length > 0 && <button className="as-action" title="折成底部一行，在原页面标出这些记录" onClick={() => walk(0, list)}>在工作台{list.length > 1 && '逐处'}看</button>}
      {report.rows.length > 5 && <button className="as-action" onClick={() => show(!expanded)}>{expanded ? '收起' : '查看全部 ' + report.rows.length + ' 项'}<ChevronDown size={13}/></button>}
      {summary && analysis && <div className="as-analyze flex flex-wrap items-center gap-2">
        <button className="as-action" onClick={() => analysis.run(summary)}><Sparkles size={14}/>让模型分析汇总</button>
        <details><summary>查看发送内容</summary><p>{analysis.config.model} · {analysis.config.endpoint}</p><p>{summary}</p></details>
      </div>}
      <button className="as-icon" aria-label="复制汇总" onClick={() => void copy()}><Copy size={15}/></button>
    </div>
  </div>;
}
