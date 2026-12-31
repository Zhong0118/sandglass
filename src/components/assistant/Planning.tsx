import { useMemoryStore } from '../../assistant/memoryStore';
import { memoryDigest } from '../../domain/assistant/memory';
import { useToday } from '../../hooks/useToday';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, Check, ChevronDown, FolderKanban, LayoutList } from 'lucide-react';
import { applyDraft, dayFacts, draftPlan, labels, planKinds, planMemories, planPrompt, selectedRows, suggestedDate,
  type PlanDraft, type PlanInput, type PlanKind, type Row } from '../../assistant/plan';
import { applyReviews, proposeReviews, refreshReview, reviewIssue, slotEnd, type ReviewSlot } from '../../assistant/reviewSlots';
import { useMarks } from '../../assistant/marks';
import { useAssistant, type Scope } from '../../assistant/state';
import { resolveScope } from '../../domain/assistant/scope';
import { namedProjects } from '../../domain/assistant/context';
import { keyOf, type ScheduleRequest, type Target } from '../../domain/schedule';
import { runModel, type ModelConfig } from '../../platform/assistantModel';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso } from '../../utils/date';
import { DateField } from '../DateField';
import { Mark } from '../DeliveryMaterial';
import { Select } from '../Select';
import { openSchedule } from '../../assistant/evidence';
import { ScheduleDraft, type DraftApi } from './ScheduleDraft';
import { Strip } from './Strip';

const get = useSandglassStore.getState;
const modes = (Object.keys(planKinds) as PlanKind[]).map(value => ({ value, label: planKinds[value] }));
const fixed = /(?:截止|交付|上线|项目)(?:日期?|时间)?[^，,。；]{0,4}(?:不动|不变|别动|不能动|不要动|不能改|不改|别改)/;
const unchanged = /不动|不变|别动|不能动|不能改|不延期|不要动|不改|别改/;
const said = (text: string) => text.trim().replace(/^\/(?:计划|拆解|排期|顺延|复盘|验收)\s*/, '');
type Props = {
  onState?: (state: 'idle' | 'thinking' | 'pending' | 'done') => void; initial: PlanKind; text: string; scope: Scope; config?: ModelConfig; back: () => void;
  requirements?: string[]; visible?: boolean; fold?: boolean; onFold?: (value: boolean) => void; paused?: boolean;
};

/** 草案接在对话后面。能对应到页面某一行的改动同时标在页面上 */
export function Planning(props: Props) {
  const [kind, set] = useState(props.initial);
  const [locked, lock] = useState(false);
  const picker = <Select ariaLabel="草案类型" variant="ghost" options={modes} value={kind} onChange={set} disabled={locked} menuWidth={150} className="as-kind"/>;
  return <section className="as-planning" aria-label="规划工作区">
    {said(props.text) && <div className="as-msg-user"><div className="as-bubble-user">{said(props.text)}</div></div>}
    <PlanEditor {...props} initial={kind} text={kind === props.initial ? props.text : ''} key={kind} lock={lock} picker={picker}/>
  </section>;
}

function PlanEditor({ onState, initial: kind, text, requirements, scope, config, back, lock, picker, visible = true, fold = false, onFold, paused = true }: Props & { lock: (value: boolean) => void; picker: ReactNode }) {
  const allProjects = useSandglassStore(s => s.projects);
  const allTasks = useSandglassStore(s => s.tasks);
  const focusSessions = useSandglassStore(s => s.focusSessions);
  const notes = useSandglassStore(s => s.notes);
  const view = resolveScope({ projects: allProjects, tasks: allTasks, focusSessions, notes }, scope);
  const projects = view.projects.filter(p => p.status !== 'done');
  const tasks = view.tasks.filter(t => !t.done);
  const settings = useAssistant(s => s.prefs);
  const day = useToday();
  const memories = useMemoryStore(s => s.memories);
  // 气泡里已经是原话，表单里只留去掉口令后的内容。
  const [goal, setGoal] = useState(() => said(text)
    .replace(kind === 'review' ? /^(?:请)?(?:帮我)?(?:写|生成|整理|追加|做)(?:一下|一份|今天|今日|的)*复盘[，,：:\s]*/ :
      kind === 'steps' ? /^(?:请)?(?:帮我)?(?:拆解|拆分)(?:一下)?[，,：:\s]*/ : /^(?:请)?(?:帮我)?(?:创建|新建)(?:一个)?项目[：:\s]*/, '').slice(0, 120));
  const parts = goal.split(/[，,。；]/);
  const constraints = kind === 'schedule' && requirements ? [...parts, ...requirements] : parts;
  const [projectId, setProject] = useState(() => {
    if (kind === 'project' && /(?:创建|新建).*项目/.test(text)) return '';
    if (scope.taskId) return scope.projects[0] ?? '';
    return namedProjects(projects, text).find(p => !parts.some(part => part.includes(p.title) && unchanged.test(part)))?.id || scope.projects[0] ||
      (kind === 'schedule' ? projects[0]?.id : '') || '';
  });
  const project = projects.find(p => p.id === projectId);
  const available = tasks.filter(t => {
    if (kind === 'schedule' && !t.dueDate) return false;
    return !projectId || t.projectId === projectId;
  });
  // 「上线日别动」说的是不改什么，不能据此选中叫「上线」的阶段。
  const keepDeadline = kind === 'schedule' && constraints.some(part => fixed.test(part) &&
    !allProjects.some(p => p.id !== projectId && part.includes(p.title)));
  const asked = parts.filter(part => !unchanged.test(part)).join('，');
  const [item, setItem] = useState(() => {
    if (kind === 'steps' && scope.taskId) return available.find(t => t.id === scope.taskId)?.id ?? '';
    if (kind === 'steps' && !projectId && (scope.overview === false || scope.notes.length)) return '';
    const candidates = kind === 'steps' && scope.phaseId ? available.filter(t => t.milestoneId === scope.phaseId) : available;
    return candidates.find(t => asked.includes(t.title))?.id || available.find(t => t.id === scope.taskId)?.id ||
      (kind === 'steps' ? candidates.find(t => t.isFocus)?.id ?? candidates[0]?.id :
        project?.milestones.find(m => !m.done && (asked.includes(m.title) || m.id === scope.phaseId))?.id) ||
      (keepDeadline && project?.milestones.find(m => !m.done)?.id) || '';
  });
  const task = available.find(t => t.id === item);
  const phase = project?.milestones.find(m => m.id === item && !m.done);
  const [customDate, setDate] = useState('');
  const oldDate = task?.dueDate || phase?.date || project?.deadline;
  const deadline = customDate || suggestedDate(goal, kind === 'schedule' && oldDate || day, day) ||
    (kind === 'schedule' ? shiftIso(oldDate || day, 3) : project?.deadline || shiftIso(day, 13));
  const [reviews, setReviews] = useState(() => kind === 'slots' ? proposeReviews(get(), scope, text) : undefined);
  const [draft, preview] = useState<PlanDraft>();
  const [error, fail] = useState('');
  const [loading, load] = useState(false);
  const [saving, save] = useState(false);
  const [undo, remember] = useState<() => Promise<void>>();
  const [message, notify] = useState('');
  const [schedule, arrange] = useState<ScheduleRequest>();
  const controller = useRef<AbortController | null>(null);
  const applying = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const input: PlanInput = { kind: kind === 'schedule' || kind === 'slots' ? 'project' : kind, goal: goal.trim(), day, deadline,
    task: kind === 'steps' ? task : undefined, project: kind === 'project' ? project : undefined,
    reviewProjectId: kind === 'review' && view.mode === 'selected' && view.projects.length === 1 ? view.projects[0].id : undefined,
    review: kind === 'review' ? get().dailyReviews.find(r => r.date === day) : undefined };
  // 发送时只用范围内的阶段和交付物。确认写入仍须校验原项目对象，不能用裁剪后的副本覆盖项目。
  const original = project && allProjects.find(p => p.id === project.id);
  const facts = kind === 'review' ? dayFacts(get(), day, scope, goal) : '';
  const model = config && settings.mode === 'model' && kind !== 'schedule' ? config : undefined;
  const allowed = scope.skipMemories || view.stale || view.mode === 'none' ? [] : memories;
  const digest = memoryDigest(planMemories(input, allowed));
  const prompt = model ? planPrompt(input, facts, allowed) : '';
  useLayoutEffect(() => {
    if (controller.current) {
      controller.current.abort();
      controller.current = null;
      load(false);
      lock(false);
      fail('工作约定已变化，请重新生成');
    }
  }, [digest, lock]);
  const chosen = draft && selectedRows(draft.rows);
  const ready = kind === 'review' || (kind === 'steps' ? task :
    kind === 'project' ? (projectId ? !!project : !!goal.trim()) : !!project && ((!item && !keepDeadline) || phase || task) && oldDate && deadline !== oldDate);

  useEffect(() => {
    onState?.(message ? 'done' : loading || saving ? 'thinking' : draft || schedule || reviews?.rows.length ? 'pending' : 'idle');
  }, [onState, message, loading, saving, draft, schedule, reviews]);
  useEffect(() => {
    load(false);
    lock(false);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [settings.config, settings.mode, lock]);
  function stop() {
    controller.current?.abort();
    controller.current = null;
    load(false);
    lock(false);
  }
  function scheduleRequest(): ScheduleRequest | undefined {
    if (!project) return;
    const target: Target = { projectId: project.id, taskId: task?.id, milestoneId: phase?.id };
    const skip = allProjects.filter(p => p.status !== 'done' && p.id !== project.id && constraints.some(part =>
      part.includes(p.title) && unchanged.test(part))).flatMap(p =>
      [keyOf({ projectId: p.id }), ...p.milestones.map(m => keyOf({ projectId: p.id, milestoneId: m.id })),
        ...allTasks.filter(t => !t.done && t.projectId === p.id).map(t => keyOf({ projectId: p.id, taskId: t.id }))]);
    // 只挪当前阶段，保留后续阶段用于提示重叠，不沿跨项目关联继续顺延。
    if (keepDeadline && phase && original) skip.push(...original.milestones.slice(original.milestones.indexOf(phase) + 1).map(m => keyOf({ projectId: project.id, milestoneId: m.id })));
    return { target, date: deadline, assistant: { skip }, scope: keepDeadline && phase ? 'later' : /联动|关联|一起/.test(goal) ? 'linked' : undefined };
  }
  async function generate(remote?: ModelConfig) {
    if (controller.current || !ready) return;
    fail('');
    if (panel.current?.querySelector('[data-date-field]:invalid')) { fail('请先修正日期'); return; }
    if (kind === 'schedule') { arrange(scheduleRequest()); return; }
    if (kind === 'project' && project?.deadline && deadline > project.deadline) {
      fail('计划交付日超出了项目截止日，请先调整排期或选更早的日期');
      return;
    }
    const job = new AbortController();
    controller.current = job;
    load(true);
    lock(true);
    try {
      const output = remote && await runModel(remote, prompt, () => {}, job.signal);
      if (job.signal.aborted) return;
      preview(draftPlan(input.project ? { ...input, project: original } : input, facts, output?.text));
    } catch (e) {
      if (!job.signal.aborted) fail(e instanceof Error ? e.message : '请重新生成草案');
    } finally { if (controller.current === job) stop(); }
  }

  async function apply(run: () => Promise<() => Promise<void>>, count: number, readBack?: () => string) {
    if (applying.current) return;
    applying.current = true;
    save(true);
    lock(true);
    fail('');
    try {
      const reverse = await run();
      remember(() => reverse);
      notify(readBack ? readBack() : '已应用 ' + count + ' 项改动');
      preview(undefined);
      arrange(undefined);
    } catch (e) { fail(e instanceof Error ? e.message : '未能应用草案'); }
    finally { applying.current = false; save(false); lock(false); }
  }
  function confirm() {
    if (!draft || !chosen?.length) return;
    if (panel.current?.querySelector<HTMLInputElement>('[data-date-field]:invalid')) {
      fail('请先修正日期'); return;
    }
    void apply(() => get().saveAssistantPlan(state => applyDraft(state, draft)), chosen.length);
  }
  // 拆出的步骤贴在项目任务卡下面，独立任务没有对应的卡片，只在纸上改。
  const placed = kind === 'steps' && draft?.input.task?.projectId ? draft.input.task.id : undefined;
  const steps = useMemo(() => placed && draft ? { taskId: placed, rows: draft.rows,
    toggle: (i: number) => { fail(''); preview(d => d && { ...d, rows: d.rows.map((r, k) => k === i ? { ...r, selected: !r.selected } : r) }); },
    edit: (i: number, title: string) => { fail(''); preview(d => d && { ...d, rows: d.rows.map((r, k) => k === i ? { ...r, title, selected: true } : r) }); },
  } : undefined, [placed, draft]);
  useEffect(() => {
    if (!visible || !steps) return;
    useMarks.setState({ steps });
    return () => useMarks.setState({ steps: undefined });
  }, [steps, visible]);
  const show = useRef(onFold);
  useEffect(() => { show.current = onFold; });
  useEffect(() => { if (placed) { get().openRecord('task', placed); show.current?.(true); } }, [placed]);
  useEffect(() => { if (schedule) { openSchedule(schedule); show.current?.(true); } }, [schedule]);
  // 一句话说清了对象和日期就直接给草案，这一步只在本机计算。
  const direct = useRef(kind === 'schedule' && !!text && !!ready && !!suggestedDate(text, day, day));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在打开时算一次
  useEffect(() => { if (direct.current) { direct.current = false; arrange(scheduleRequest()); } }, []);

  const update = (row: Row, patch: Partial<Row>) => {
    fail('');
    if (draft) preview({ ...draft, rows: draft.rows.map(r => r === row ? { ...r, ...patch } : r) });
  };
  const revert = undo && <button className="as-action" disabled={saving} onClick={async () => {
    save(true);
    try { await undo(); remember(undefined); notify('已撤销这次改动'); }
    catch (e) { fail(e instanceof Error ? e.message : '未能撤销'); }
    finally { save(false); }
  }}>撤销本次</button>;
  const timeline = useSandglassStore(s => s.view === 'calendar');
  // 时间轴只画项目和阶段，单个任务改期仍在任务卡上看。
  const elsewhere = schedule && !schedule.target.taskId && <button type="button" className="as-icon" aria-label={timeline ? '在项目里看' : '在时间轴上看'} title={timeline ? '在项目里看' : '在时间轴上看'}
    onClick={() => openSchedule(schedule, timeline ? 'project' : 'gantt')}>{timeline ? <FolderKanban size={16}/> : <CalendarDays size={16}/>}</button>;
  const strip = (content: ReactNode, actions: ReactNode) => fold && visible && <Strip state={message ? 'done' : 'pending'} paused={paused}><div className="as-strip-row">
    {content}{elsewhere}<button type="button" className="as-icon" aria-label="看清单，接着说" title="看清单，接着说" onClick={() => onFold?.(false)}><LayoutList size={16}/></button>{actions}
    <button type="button" className="as-icon" aria-label="收起助理" title="收起，内容留着" onClick={() => useAssistant.getState().hide(true)}><ChevronDown size={17}/></button>
  </div></Strip>;
  if (message) return <div className="as-plan-result" role="status">
    <Check size={15} strokeWidth={3}/><span>{message}</span>{revert}
    {error && <div role="alert" className="as-plan-error">{error}</div>}
    {strip(<span className="as-strip-text"><b>{message}</b>{error ? <small role="alert">{error}</small> : undo ? <small>也可以在「最近改动」里查看</small> : null}</span>, revert)}
  </div>;

  const cancel = <button className="as-action" disabled={saving} onClick={back}>不用了</button>;
  if (reviews) {
    const { rows, count } = reviews;
    const selected = rows.filter(r => r.selected);
    const change = (row: ReviewSlot, patch: Partial<ReviewSlot>) => {
      fail('');
      const select = patch.selected ?? true;
      setReviews({ count, rows: rows.map(r => r === row ? { ...r, ...patch, selected: select }
        : select && row.card === r.card ? { ...r, selected: false } : r) });
    };
    const recheck = (row: ReviewSlot) => {
      try { setReviews({ count, rows: refreshReview(get(), scope, rows, row) }); fail(''); }
      catch (e) { fail(e instanceof Error ? e.message : '请重新核对'); }
    };
    const submit = () => {
      if (panel.current?.querySelector('[data-date-field]:invalid')) { fail('请先修正日期'); return; }
      void apply(() => get().saveAssistantPlan(s => applyReviews(s, scope, rows)), selected.length, () => {
        const saved = get().tasks.filter(t => selected.some(r => r.taskId === t.id));
        return '已写入 ' + saved.length + ' 个验收时段 · ' + saved.map(t =>
          t.title + ' ' + t.scheduledDate + ' ' + t.scheduledStart + '–' + t.scheduledEnd).join('、');
      });
    };
    return <div ref={panel}>
      <p className="as-lead">{!count ? '当前范围没有待验收的交付物' : !rows.length ? '未来 7 天没有可用的 30 分钟时段' :
        count + ' 项待验收，按目标日期先排 ' + Math.min(count, rows.length) + ' 项'}</p>
      <div className="as-plan-top">{picker}<small>本机避开日历忙时 · 只建关联任务，交付物仍待验收</small></div>
      <div inert={saving}>{rows.map((row, i) => {
        const issue = row.selected && !saving && reviewIssue(get(), scope, rows, row);
        return <div className="as-plan-row" key={row.taskId}>
          <button type="button" role="checkbox" aria-checked={row.selected} aria-label={'验收时段 ' + (i + 1)}
            onClick={() => change(row, { selected: !row.selected })}><Mark checked={row.selected}/>时段 {i + 1}</button>
          <p>{row.project} · {row.card.title}{row.card.targetDate && ' · 目标 ' + row.card.targetDate}</p>
          <div className="as-plan-dates flex flex-wrap items-center gap-1">
            <DateField required value={row.date} label={'验收日期 ' + (i + 1)} onChange={date => change(row, { date })}/>
            <input type="time" className="sg-bare" aria-label={'开始时间 ' + (i + 1)} value={row.start}
              onChange={e => change(row, { start: e.target.value })}/><span>– {slotEnd(row.start)}</span>
          </div>
          {issue && <p className="as-plan-error">{issue} <button className="as-action" onClick={() => recheck(row)}>重新核对这项</button></p>}
        </div>;
      })}</div>
      {error && <div role="alert" className="as-plan-error">未写入 · {error}</div>}
      <div className="as-plan-actions"><small role="status">{saving ? '排队保存中…' : selected.length ? '等待确认' : ''}</small>
        {cancel}<button className="as-primary" disabled={saving || !selected.length} onClick={submit}>确认安排 {selected.length} 项</button></div>
    </div>;
  }
  if (schedule) return <ScheduleDraft request={schedule} keepDeadline={keepDeadline} visible={visible}>{(api: DraftApi, list) => {
    const submit = <button className="as-primary" disabled={saving || !api.count} onClick={() => void apply(api.apply, api.count)}>{saving ? '保存中…' : '应用 ' + api.count + ' 项'}</button>;
    return <>
      <p className="as-lead">{api.lead}</p>
      <div className="as-plan-top">{picker}{api.note && <small>{api.note}</small>}<span className="flex-1"/><button className="as-action" onClick={() => { openSchedule(schedule); onFold?.(true); }}>在页面上看</button></div>
      <div inert={saving}>{list}</div>
      {(error || api.warning) && <div role="alert" className="as-plan-error" data-soft={!error || undefined}>{error || api.warning}</div>}
      <div className="as-plan-actions"><button className="as-action" disabled={saving} onClick={() => { arrange(undefined); fail(''); }}>重新选</button>{cancel}{submit}</div>
      {strip(<span className="as-strip-text"><b>{api.lead}</b><small>{error || api.warning || '改动标在页面上，可以逐项勾掉或改'}</small></span>, submit)}
    </>;
  }}</ScheduleDraft>;

  const submit = <button className="as-primary" aria-label={saving ? undefined : '确认应用 ' + (chosen?.length ?? 0) + ' 项'} disabled={saving || !chosen?.length} onClick={confirm}>{saving ? '保存中…' : '应用 ' + chosen?.length + ' 项'}</button>;
  return <>
    {!draft && <div className="as-plan-top">{picker}</div>}
    <div className="as-plan-body" ref={panel} inert={loading || saving}>
      {draft ? <>
        <div className="as-plan-summary">
          <p className="as-lead">{kind === 'project' ? (draft.input.project ? '增补 · ' + draft.input.project.title : '新建项目 · ' + draft.input.goal)
            : kind === 'steps' ? draft.input.task?.title : day + ' · 追加复盘'}</p>
          <div className="as-plan-top">{picker}<small>{kind === 'project' ? '交付日 ' + draft.input.deadline + '，只添加选中的内容' :
            kind === 'steps' ? '保留已有步骤，勾选后追加' : '保留原文和心情，待办与到期提醒独立选择'}</small>
          {placed && <button className="as-action ml-auto" onClick={() => { get().openRecord('task', placed); onFold?.(true); }}>在页面上看</button>}
          {kind === 'project' && <button className="as-action ml-auto" onClick={() => preview({ ...draft, rows: draft.rows.map(r =>
            ({ ...r, selected: r.kind === 'phase' ? r.selected : !draft.rows.some(c => c.selected && c.kind !== 'phase') })) })}>
            {draft.rows.some(c => c.selected && c.kind !== 'phase') ? '只选阶段' : '选回交付物和任务'}</button>}</div>
        </div>
        {draft.rows.map((r, i) => {
          if (r.parent !== undefined && !draft.rows[r.parent].selected) return null;
          const reviewKey = r.kind === 'winNote' || r.kind === 'nextStepNote' || r.kind === 'blockerNote' ? r.kind : undefined;
          return <div data-kind={r.kind} className={'as-plan-row ' + (r.parent === undefined ? '' : 'is-child')} key={i}>
            <button type="button" role="checkbox" aria-checked={r.selected} aria-label={labels[r.kind] + ' ' + r.title}
              onClick={() => update(r, { selected: !r.selected })}><Mark checked={r.selected}/>{labels[r.kind]}</button>
            {reviewKey && draft.input.review?.[reviewKey] && <p>原文 · {draft.input.review[reviewKey]}</p>}
            <textarea className="sg-bare" aria-label={labels[r.kind] + '内容'} placeholder={'补充' + labels[r.kind]} rows={reviewKey ? 2 : 1}
              maxLength={reviewKey ? 800 : 120} value={r.title} onChange={e => update(r, { title: e.target.value, selected: true })}/>
            {r.criteria !== undefined && <textarea className="sg-bare" aria-label="验收要求" placeholder="填写验收要求" rows={1} value={r.criteria} maxLength={300}
              onChange={e => update(r, { criteria: e.target.value })}/>}
            {r.date !== undefined && r.selected && <div className="as-plan-dates flex flex-wrap items-center gap-1">
              {r.start !== undefined && <><DateField required value={r.start} label="开始日" className="w-[145px]" onChange={start => update(r, { start })}/><ArrowRight size={12}/></>}
              <DateField required value={r.date} label={labels[r.kind] + '日期'} className="w-[145px]" onChange={date => update(r, { date })}/>
            </div>}
          </div>;
        })}
      </> : <>
        {kind !== 'review' && <div className="space-y-2">
          <span>项目</span>
          <Select ariaLabel="规划项目" value={projectId} options={[
            ...(kind === 'schedule' ? [] : [{ value: '', label: kind === 'steps' ? '全部未完成任务' : '新建项目' }]),
            ...projects.map(p => ({ value: p.id, label: p.title, dot: p.color }))]}
            onChange={id => { setProject(id); setItem(keepDeadline ? projects.find(p => p.id === id)?.milestones.find(m => !m.done)?.id ?? '' : ''); setDate(''); fail(''); }}/>
        </div>}
        {(kind === 'schedule' || kind === 'steps') && <div className="space-y-2">
          <span>{kind === 'schedule' ? '需要改期的项目、阶段或任务' : '要拆解的任务'}</span>
          <Select ariaLabel="规划对象" value={item} placeholder="请选择" onChange={id => { setItem(id); setDate(''); }} options={[
            ...(kind !== 'schedule' ? [] : [{ value: '', label: '整个项目', disabled: keepDeadline || !project?.deadline },
              ...(project?.milestones.filter(m => !m.done).map(m => ({ value: m.id, label: m.title, hint: m.date, group: '阶段' })) ?? [])]),
            ...available.map(t => ({ value: t.id, label: t.title, hint: t.dueDate ?? undefined, group: '任务' }))]}/>
          {task?.subtasks.length ? <p>已有 {task.subtasks.length} 步 · {task.subtasks.map(t => t.title).join('、')}</p> : null}
        </div>}
        {kind !== 'schedule' && <label>
          {kind === 'review' ? '今天想记住什么' : kind === 'steps' ? '拆解要求（选填）' : project ? '交付目标' : '新项目名称'}
          <textarea className="sg-bare" value={goal} rows={3} maxLength={120} onChange={e => setGoal(e.target.value)}
            placeholder={kind === 'review' ? '比如，明早先核对审稿意见' : kind === 'steps' ? '比如，每一步控制在 20 分钟' : '比如，提交一版可演示的产品原型'}/>
        </label>}
        {(kind === 'schedule' || kind === 'project') && <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{kind === 'schedule' ? '从 ' + (oldDate || '未定') + ' 调到' : '计划交付日'}</span>
          <DateField required label="计划交付日" value={deadline} onChange={setDate}/>
        </div>}
        {kind === 'review' && <p>{facts || '今天还没有完成或专注记录，可以手动补充。'}</p>}
        {kind === 'schedule' ? <p>{keepDeadline && !item ? '项目截止日不动，当前没有未完成的阶段。可以选择有截止日的任务。' :
          oldDate ? '下一步查看联动范围，可以逐项排除。' : '这个项目没有截止日，可选择已有日期的阶段或任务。'}</p> :
          model ? <details><summary>使用 {model.model} · 查看发送内容</summary><pre>{prompt}</pre></details>
            : <p>本机模板 · 生成后可以改字、改日期，按需采纳</p>}
      </>}
    </div>
    {error && <div role="alert" className="as-plan-error">{error}</div>}
    <div className="as-plan-actions">
      {draft ? <>
        <button className="as-action" disabled={saving} onClick={() => { preview(undefined); fail(''); }}>重新规划</button>{cancel}{submit}
      </> : loading ? <button className="as-action" onClick={stop}>停止生成</button> : <>{cancel}
        {model && <button className="as-action" disabled={!ready} onClick={() => void generate()}>用本机模板</button>}
        <button className="as-primary" disabled={!ready} onClick={() => void generate(model)}>
          {kind === 'schedule' ? '预览联动排期' : '生成草案'}<ArrowRight size={14}/></button>
      </>}
    </div>
    {placed && strip(<span className="as-strip-text"><b>给「{draft!.input.task!.title}」加 {chosen?.length} 步</b><small>{error || '步骤贴在任务下面，可以逐项勾掉或改'}</small></span>, submit)}
  </>;
}
