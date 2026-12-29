import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCheck, RotateCcw } from 'lucide-react';
import { applyDraft, dayFacts, draftPlan, labels, planKinds, planPrompt, selectedRows, suggestedDate,
  type PlanDraft, type PlanInput, type PlanKind, type Row } from '../../assistant/plan';
import { useAssistant, type Scope } from '../../assistant/state';
import { resolveScope } from '../../domain/assistant/scope';
import { namedProjects } from '../../domain/assistant/context';
import { keyOf, type Target } from '../../domain/schedule';
import { runModel, type ModelConfig } from '../../platform/assistantModel';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso, todayIso } from '../../utils/date';
import { DateField } from '../DateField';
import { Mark } from '../DeliveryMaterial';
import { Segmented } from '../Segmented';
import { Select } from '../Select';

const get = useSandglassStore.getState;
const modes = (Object.keys(planKinds) as PlanKind[]).map(key => ({ key, label: planKinds[key] }));
type Props = { onState?: (state: 'idle' | 'thinking' | 'pending' | 'done') => void; initial: PlanKind; text: string; scope: Scope; config?: ModelConfig; back: () => void };

export function Planning(props: Props) {
  const [kind, set] = useState(props.initial);
  const [locked, lock] = useState(false);
  return <section className="as-planning" aria-label="规划工作区">
    <div className="as-plan-top flex items-center gap-2">
      <button className="as-icon" title="返回对话" aria-label="返回对话" onClick={props.back}><ArrowLeft size={16}/></button>
      <div className="min-w-0 flex-1" inert={locked}><Segmented options={modes} value={kind} onChange={set} label="规划类型"/></div>
    </div>
    <PlanEditor {...props} initial={kind} key={kind} lock={lock}/>
  </section>;
}

function PlanEditor({ onState, initial: kind, text, scope, config, back, lock }: Props & { lock: (value: boolean) => void }) {
  const allProjects = useSandglassStore(s => s.projects);
  const allTasks = useSandglassStore(s => s.tasks);
  const focusSessions = useSandglassStore(s => s.focusSessions);
  const view = resolveScope({ projects: allProjects, tasks: allTasks, focusSessions, notes: [] }, scope);
  const projects = view.projects.filter(p => p.status !== 'done');
  const tasks = view.tasks.filter(t => !t.done);
  const settings = useAssistant(s => s.prefs);
  const day = todayIso();
  const [goal, setGoal] = useState(() => text.replace(/^\/(?:计划|拆解|排期|顺延|复盘)\s*/, '')
    .replace(/^(?:请)?(?:帮我)?(?:创建|新建)(?:一个)?项目[：:\s]*/, '').slice(0, 120));
  const [projectId, setProject] = useState(() => {
    if (kind === 'project' && /(?:创建|新建).*项目/.test(text)) return '';
    if (scope.taskId) return scope.projects[0] ?? '';
    return namedProjects(projects, text).find(p =>
      !text.split(/[，,。；]/).some(part =>
      part.includes(p.title) && /不动|不变|别动|不能动|不延期|不要动/.test(part)))?.id || scope.projects[0] ||
      (kind === 'schedule' ? projects[0]?.id : '') || '';
  });
  const project = projects.find(p => p.id === projectId);
  const available = tasks.filter(t => {
    if (kind === 'schedule' && !t.dueDate) return false;
    return !projectId || t.projectId === projectId;
  });
  const [item, setItem] = useState(() => {
    if (kind === 'steps' && scope.taskId) return available.find(t => t.id === scope.taskId)?.id ?? '';
    if (kind === 'steps' && !projectId && (scope.overview === false || scope.notes.length)) return '';
    const candidates = kind === 'steps' && scope.phaseId ? available.filter(t => t.milestoneId === scope.phaseId) : available;
    return candidates.find(t => goal.includes(t.title))?.id || available.find(t => t.id === scope.taskId)?.id ||
      (kind === 'steps' ? candidates.find(t => t.isFocus)?.id ?? candidates[0]?.id :
        project?.milestones.find(m => !m.done && (goal.includes(m.title) || m.id === scope.phaseId))?.id) || '';
  });
  const task = available.find(t => t.id === item);
  const phase = project?.milestones.find(m => m.id === item && !m.done);
  const [customDate, setDate] = useState('');
  const oldDate = task?.dueDate || phase?.date || project?.deadline;
  const deadline = customDate || suggestedDate(goal, kind === 'schedule' && oldDate || day, day) ||
    (kind === 'schedule' ? shiftIso(oldDate || day, 3) : project?.deadline || shiftIso(day, 13));
  const [draft, preview] = useState<PlanDraft>();
  const [error, fail] = useState('');
  const [loading, load] = useState(false);
  const [saving, save] = useState(false);
  const [undo, remember] = useState<() => Promise<void>>();
  const [message, notify] = useState('');
  const controller = useRef<AbortController | null>(null);
  const applying = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const input: PlanInput = { kind: kind === 'schedule' ? 'project' : kind, goal: goal.trim(), day, deadline,
    task: kind === 'steps' ? task : undefined, project: kind === 'project' ? project : undefined,
    review: kind === 'review' ? get().dailyReviews.find(r => r.date === day) : undefined };
  // 发送时只用范围内的阶段和交付物。确认写入仍须校验原项目对象，不能用裁剪后的副本覆盖项目。
  const original = project && allProjects.find(p => p.id === project.id);
  const facts = kind === 'review' ? dayFacts(get(), day, scope, goal) : '';
  const model = config && settings.mode === 'model' && kind !== 'schedule' ? config : undefined;
  const chosen = draft && selectedRows(draft.rows);
  const ready = kind === 'review' || (kind === 'steps' ? task :
    kind === 'project' ? (projectId ? !!project : !!goal.trim()) : !!project && (!item || phase || task) && oldDate && deadline !== oldDate);

  useEffect(() => {
    onState?.(message ? 'done' : loading || saving ? 'thinking' : draft ? 'pending' : 'idle');
  }, [onState, message, loading, saving, draft]);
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
  async function generate(remote?: ModelConfig) {
    if (controller.current || !ready) return;
    fail('');
    if (panel.current?.querySelector('[data-date-field]:invalid')) { fail('请先修正日期'); return; }
    if (kind === 'schedule' && project) {
      const target: Target = { projectId: project.id, taskId: task?.id, milestoneId: phase?.id };
      const skip = allProjects.filter(p => p.status !== 'done' && p.id !== project.id && goal.split(/[，,。；]/).some(part =>
        part.includes(p.title) && /不动|不变|别动|不能动|不延期|不要动/.test(part))).flatMap(p =>
        [keyOf({ projectId: p.id }), ...p.milestones.map(m => keyOf({ projectId: p.id, milestoneId: m.id })),
          ...allTasks.filter(t => !t.done && t.projectId === p.id).map(t => keyOf({ projectId: p.id, taskId: t.id }))]);
      get().editSchedule({ target, date: deadline, assistant: { skip }, scope: /联动|关联|一起/.test(goal) ? 'linked' : undefined });
      back();
      useAssistant.getState().hide(true);
      return;
    }
    if (kind === 'project' && project?.deadline && deadline > project.deadline) {
      fail('计划交付日超出了项目截止日，请先调整排期或选更早的日期');
      return;
    }
    const job = new AbortController();
    controller.current = job;
    load(true);
    lock(true);
    try {
      const output = remote && await runModel(remote, planPrompt(input, facts), () => {}, job.signal);
      if (job.signal.aborted) return;
      preview(draftPlan(input.project ? { ...input, project: original } : input, facts, output?.text));
      panel.current?.scrollTo?.(0, 0);
    } catch (e) {
      if (!job.signal.aborted) fail(e instanceof Error ? e.message : '请重新生成草案');
    } finally { if (controller.current === job) stop(); }
  }

  async function confirm() {
    if (applying.current || !draft || !chosen?.length) return;
    if (panel.current?.querySelector<HTMLInputElement>('[data-date-field]:invalid')) {
      fail('请先修正日期'); return;
    }
    applying.current = true;
    save(true);
    lock(true);
    fail('');
    try {
      const reverse = await get().saveAssistantPlan(state => applyDraft(state, draft));
      remember(() => reverse);
      notify('已应用 ' + chosen.length + ' 项改动');
      preview(undefined);
    } catch (e) { fail(e instanceof Error ? e.message : '未能应用草案'); }
    finally { applying.current = false; save(false); lock(false); }
  }
  const update = (row: Row, patch: Partial<Row>) => {
    fail('');
    if (draft) preview({ ...draft, rows: draft.rows.map(r => r === row ? { ...r, ...patch } : r) });
  };
  if (message) return <div className="as-plan-result">
    <CheckCheck size={24} color="var(--accent)"/><strong>{message}</strong>
    <span>可在「最近改动」查看记录</span>
    {error && <div role="alert">{error}</div>}
    <div className="flex gap-2">
      {undo && <button className="as-action" disabled={saving} onClick={async () => {
        save(true);
        try { await undo(); remember(undefined); notify('已撤销这次改动'); }
        catch (e) { fail(e instanceof Error ? e.message : '未能撤销'); }
        finally { save(false); }
      }}><RotateCcw size={14}/>撤销本次</button>}
      <button className="as-primary" onClick={back}>回到对话</button>
    </div>
  </div>;

  return <>
    <div className="as-scroll as-plan-body" ref={panel} inert={loading || saving}>
      {draft ? <>
        <div className="as-plan-summary">
          <strong>{kind === 'project' ? (draft.input.project ? '增补 · ' + draft.input.project.title : '新建项目 · ' + draft.input.goal)
            : kind === 'steps' ? draft.input.task?.title : day + ' · 追加复盘'}</strong>
          <span>{kind === 'project' ? '交付日 ' + draft.input.deadline + '，只添加选中的内容' :
            kind === 'steps' ? '保留已有步骤，勾选后追加' : '保留原文和心情，待办与到期提醒独立选择'}</span>
          {kind === 'project' && <button className="sg-link" onClick={() => preview({ ...draft, rows: draft.rows.map(r =>
            ({ ...r, selected: r.kind === 'phase' ? r.selected : !draft.rows.some(c => c.selected && c.kind !== 'phase') })) })}>
            {draft.rows.some(c => c.selected && c.kind !== 'phase') ? '只选阶段' : '选回交付物和任务'}</button>}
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
            onChange={id => { setProject(id); setItem(''); setDate(''); fail(''); }}/>
        </div>}
        {(kind === 'schedule' || kind === 'steps') && <div className="space-y-2">
          <span>{kind === 'schedule' ? '需要改期的项目、阶段或任务' : '要拆解的任务'}</span>
          <Select ariaLabel="规划对象" value={item} placeholder="请选择" onChange={id => { setItem(id); setDate(''); }} options={[
            ...(kind !== 'schedule' ? [] : [{ value: '', label: '整个项目', disabled: !project?.deadline },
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
        {kind === 'schedule' ? <p>{oldDate ? '下一步查看联动范围，可以逐项排除。' : '这个项目没有截止日，可选择已有日期的阶段或任务。'}</p> :
          model ? <details><summary>使用 {model.model} · 查看发送内容</summary><pre>{planPrompt(input, facts)}</pre></details>
            : <p>本机模板 · 生成后可以改字、改日期，按需采纳</p>}
      </>}
    </div>
    {error && <div role="alert" className="as-plan-error">{error}</div>}
    <div className="as-plan-actions">
      {draft ? <>
        <button className="as-action" disabled={saving} onClick={() => { preview(undefined); fail(''); }}>重新规划</button>
        <button className="as-primary" disabled={saving || !chosen?.length} onClick={() => void confirm()}>
          <Check size={14}/>{saving ? '保存中…' : '确认应用 ' + chosen?.length + ' 项'}</button>
      </> : loading ? <button className="as-action" onClick={stop}>停止生成</button> : <>
        {model && <button className="as-action" disabled={!ready} onClick={() => void generate()}>用本机模板</button>}
        <button className="as-primary" disabled={!ready} onClick={() => void generate(model)}>
          {kind === 'schedule' ? '预览联动排期' : '生成草案'}<ArrowRight size={14}/></button>
      </>}
    </div>
  </>;
}
