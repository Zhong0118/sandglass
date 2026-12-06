import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Bookmark, Check, ChevronDown, ChevronRight, ExternalLink, FileText, FolderOpen, Link2, NotebookPen, Paperclip, Pencil, Plus, SquareCheck, X } from 'lucide-react';
import { Select } from '../../components/Select';
import { DELIVERABLE_OPTIONS, DELIVERABLE_TONE } from '../../components/statusOptions';
import { deliverableMaterials, deliverableNotes, isNoteEvidence, type DeliverableInput } from '../../domain/deliverables';
import { DELIVERABLE_STATUS_LABEL, type Deliverable, type Project, type Task } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { openMaterial } from './shared';

const section = 'border-t border-[var(--hairline)] px-3 py-2.5';
const row = 'sg-row flex min-w-0 items-center gap-2 py-1.5 text-xs';
const source = 'flex min-w-0 flex-1 items-center gap-2 text-left hover:text-[var(--accent-ink)]';
const iconButton = 'shrink-0 rounded-[var(--radius-sm)] p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]';

function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="mb-1 flex items-center justify-between gap-2"><h4 className="sg-section-title text-[14px]">{children}</h4>{action}</div>;
}
function SourceName({ title, kind, children }: { title: string; kind: string; children: ReactNode }) {
  return <>
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]">{children}</span>
    <span className="min-w-0"><span className="block break-words text-[13px] font-medium">{title}</span>
      <span className="block text-[11px] text-[var(--ink-muted)]">{kind}</span></span>
  </>;
}
function Evidence({ name, selected, toggle }: { name: string; selected: boolean; toggle: () => void }) {
  return <button type="button" tabIndex={0} aria-label={`${name} · 用作证据`} aria-pressed={selected} onClick={toggle}
    className={'inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] border px-1.5 py-1 text-[11px] ' + (selected
      ? 'border-transparent bg-[var(--accent-soft)] text-[var(--accent-ink)]' : 'border-[var(--hairline)] text-[var(--ink-muted)]')}>
    {selected ? <Check size={12}/> : <Bookmark size={12}/>} {selected ? '已选证据' : '用作证据'}</button>;
}
export function DeliverableCard({ project, item: d, tasks, target, edit }: {
  project: Project; item: Deliverable; tasks: Task[]; target?: { sourceId?: string };
  edit: (section: 'title' | 'materials' | 'criteria', origin: HTMLElement) => void;
}) {
  const notes = useSandglassStore(s => s.notes);
  const store = useSandglassStore.getState;
  const [expanded, setExpanded] = useState(!!target);
  const status = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const region = useId();
  const materials = deliverableMaterials(project, d);
  const relatedTasks = tasks.filter(t => t.deliverableId === d.id);
  const relatedNotes = deliverableNotes(notes, project.id, d.id);
  const tone = DELIVERABLE_TONE[d.status];
  const lastDate = d.statusHistory[d.statusHistory.length - 1]?.date;
  useLayoutEffect(() => { if (target) setExpanded(true); }, [target]);
  useLayoutEffect(() => {
    if (!target || !expanded) return;
    const entity = target.sourceId && Array.from(card.current?.querySelectorAll<HTMLElement>('[data-source]') ?? []).find(el => el.dataset.source === target.sourceId);
    const focus = entity || status.current || card.current?.querySelector<HTMLButtonElement>('[aria-expanded]');
    focus?.focus({ preventScroll: true });
    focus?.scrollIntoView({ block: 'nearest' });
  }, [target, expanded]);

  const write = (patch: DeliverableInput) => { void store().updateDeliverable(project.id, d.id, patch).catch(err => store().showToast(String(err))); };
  const origin = (sourceId: string) => ({ label: d.title, projectTarget: { kind: 'deliverable' as const, id: d.id, sourceId } });
  const statusSelect = <Select ref={status} tabIndex={0} ariaLabel={'交付物验收状态：' + d.title}
    variant="chip" value={d.status} options={DELIVERABLE_OPTIONS} onChange={value => void store().chooseDeliverableStatus(project.id, d.id, value)} />;
  const manage = (part: 'materials' | 'criteria', label: string, empty: boolean) => <button type="button" tabIndex={0} className={iconButton} title={label} aria-label={label}
    onClick={e => edit(part, e.currentTarget)}>{empty ? <Plus size={14}/> : <Pencil size={13}/>}</button>;

  return <div ref={card} onClickCapture={() => store().rememberWork(project.id, d.id)} className="min-w-0 rounded-[var(--radius-md)] border border-[var(--hairline-strong)] bg-[var(--bg-surface)]">
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-[var(--radius-md)] bg-[var(--bg-elevated)] px-2 py-1.5">
      <button type="button" tabIndex={0} aria-expanded={expanded} aria-controls={region} className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left text-[13px] font-semibold" onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronDown size={14} className="shrink-0"/> : <ChevronRight size={14} className="shrink-0"/>}<span className="break-words">{d.title}</span></button>
      {expanded ? <span className="rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px]" style={{ background: tone.bg, color: tone.fg }}>{DELIVERABLE_STATUS_LABEL[d.status]}</span> : statusSelect}
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] text-[var(--ink-muted)]"><Paperclip size={12}/>材料 {materials.length}</span>
    </div>
    {expanded && <div id={region} role="region" aria-label={d.title + '验收'}>
      <section className={section}><SectionTitle action={manage('criteria', '编辑验收条件', !d.criteria.length)}>验收条件 <small className="sg-label">{d.criteria.filter(c => c.checkedOn).length} / {d.criteria.length}</small></SectionTitle>
        {d.criteria.map(c => <label key={c.id} className="flex items-center gap-2 py-1 text-xs">
          <input type="checkbox" tabIndex={0} className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" checked={!!c.checkedOn} onChange={e => write({ criteria: d.criteria.map(x => ({ id: x.id, title: x.title, checked: x.id === c.id ? e.target.checked : !!x.checkedOn })) })}/>
          <span className="min-w-0 flex-1 break-words">{c.title}</span>{c.checkedOn && <time className="font-mono-num text-[11px] text-[var(--ink-muted)]" dateTime={c.checkedOn} title={c.checkedOn}>{c.checkedOn.slice(5)}</time>}</label>)}
        {!d.criteria.length && <p className="sg-label">尚未填写验收条件</p>}
      </section>
      <section className={section}><SectionTitle action={manage('materials', '编辑交付材料', !materials.length)}>交付材料 <small className="sg-label">{materials.length}</small></SectionTitle>
        {materials.map(m => <div key={m.id} className={row}><button type="button" tabIndex={0} className={source} title={m.value} onClick={() => void openMaterial(m)}>
          <SourceName title={m.name} kind={m.kind === 'link' ? '链接' : m.kind === 'folder' ? '文件夹' : m.kind === 'file' ? '文件' : '本地路径'}>
            {m.kind === 'link' ? <Link2 size={15}/> : m.kind === 'folder' ? <FolderOpen size={15}/> : <FileText size={15}/>}
          </SourceName>{m.kind === 'link' && <ExternalLink size={11}/>}</button>
          <Evidence name={m.name} selected={m.evidence} toggle={() => write({ materials: d.materialRefs.map(ref => ref.id === m.id ? { id: ref.id, evidence: !ref.evidence } : { id: ref.id }) })}/></div>)}
        {!materials.length && <p className="sg-label">尚未绑定材料</p>}
      </section>
      <section className={section}><SectionTitle>相关任务与笔记</SectionTitle>
        {relatedTasks.map(t => <div key={t.id} className={row}><button className={source} type="button" tabIndex={0} data-source={t.id} onClick={() => store().openTaskDialog({ taskId: t.id, origin: origin(t.id) })}>
          <SourceName title={t.title} kind="任务"><SquareCheck size={15}/></SourceName><ChevronRight size={12}/></button></div>)}
        {relatedNotes.map(n => <div key={n.id} className={row}><button className={source} type="button" tabIndex={0} data-source={n.id} onClick={() => store().openNote(n.id, origin(n.id))}>
          <SourceName title={n.title || '未命名笔记'} kind="笔记"><NotebookPen size={15}/></SourceName><ChevronRight size={12}/></button>
          <Evidence name={n.title || '未命名笔记'} selected={isNoteEvidence(n,d.id)} toggle={() => write({ evidenceNoteIds: relatedNotes.filter(x => x.id === n.id ? !isNoteEvidence(n,d.id) : isNoteEvidence(x,d.id)).map(x => x.id) })}/></div>)}
        {!relatedTasks.length && !relatedNotes.length && <p className="sg-label">尚未关联任务或笔记</p>}
      </section>
      <div className={section}><div className="flex flex-wrap items-center gap-2 text-xs"><span>验收状态</span>{statusSelect}
        {lastDate && <time className="sg-label" dateTime={lastDate} title={d.statusHistory.map(h => h.date + ' · ' + DELIVERABLE_STATUS_LABEL[h.status]).join('\n')}>{lastDate} 更新</time>}
        <div className="ml-auto flex items-center gap-1"><button tabIndex={0} type="button" aria-label={'编辑交付物：' + d.title} onClick={e => edit('title',e.currentTarget)} className={iconButton}><Pencil size={13}/></button>
          <button tabIndex={0} type="button" aria-label={'删除交付物：' + d.title} onClick={() => void store().deleteDeliverable(project.id,d.id)} className={iconButton}><X size={13}/></button></div></div>
        <input className="mt-2 w-full bg-transparent py-1 text-xs" aria-label="交付结果" value={d.outcomeNote} onChange={e => write({ outcomeNote: e.target.value })} placeholder="填写交付结果、量化指标或验收反馈…" /></div>
    </div>}
  </div>;
}
