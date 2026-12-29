import { Minus, Plus } from 'lucide-react';
import { useMarks, type DateChange, type MarkKey } from '../assistant/marks';
import type { Task } from '../domain/types';
import { Mark } from './DeliveryMaterial';

const mmdd = (iso: string) => iso.slice(5).replace('-', '/');
const step = 'relative rounded-[var(--radius-sm)] p-0.5 after:absolute after:-inset-1.5 hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]';

/** 旧日期 → 新日期，页面行和助理清单共用 */
export function DateDiff({ change: c, name, check = true }: { change: DateChange; name: string; check?: boolean }) {
  return <span className="sg-draft" data-off={!c.on || undefined}>
    {check && c.toggle && <button type="button" role="checkbox" aria-checked={c.on} aria-label={'改期 ' + name} onClick={c.toggle}><Mark checked={c.on}/></button>}
    <s>{mmdd(c.from)}</s>
    {c.shift && <button type="button" className={step} aria-label="早一天" title="早一天" onClick={() => c.shift!(-1)}><Minus size={11}/></button>}
    <b>{mmdd(c.to)}</b>
    {c.shift && <button type="button" className={step} aria-label="晚一天" title="晚一天" onClick={() => c.shift!(1)}><Plus size={11}/></button>}
  </span>;
}

/** 有草案时写出改动，没有就显示页面原来的日期 */
export function DraftDate({ mark, name, children }: { mark: MarkKey; name: string; children?: React.ReactNode }) {
  const change = useMarks(s => s.dates?.get(mark));
  return change ? <DateDiff change={change} name={name}/> : children;
}

/** 收起的交付卡看不到任务，草案期间把会改期的任务列在卡下 */
export function DraftTasks({ tasks }: { tasks: Task[] }) {
  const dates = useMarks(s => s.dates);
  const rows = dates && tasks.filter(t => dates.has(`task:${t.id}`));
  return rows?.length ? <ul className="mb-1.5 ml-5 space-y-1.5 text-[12.5px]">{rows.map(t => <li key={t.id} className="flex items-center justify-between gap-3">
    <span className="min-w-0 break-words">{t.title}</span><DateDiff change={dates!.get(`task:${t.id}`)!} name={t.title}/></li>)}</ul> : null;
}

/** 拆出来的步骤先贴在任务下面 */
export function DraftSteps({ taskId }: { taskId: string }) {
  const draft = useMarks(s => s.steps?.taskId === taskId ? s.steps : undefined);
  if (!draft) return null;
  return <ul aria-label="待确认的步骤" className="mb-2 space-y-1 rounded-[var(--radius-md)] bg-[var(--accent-soft)] p-2 text-[12.5px]">
    {draft.rows.map((r, i) => <li key={i} className="flex items-start gap-2">
      <button type="button" role="checkbox" aria-checked={r.selected} aria-label={'采纳 ' + r.title} className="mt-0.5" onClick={() => draft.toggle(i)}><Mark checked={r.selected}/></button>
      <textarea rows={1} maxLength={120} aria-label={'步骤 ' + (i + 1)} value={r.title} onChange={e => draft.edit(i, e.target.value)}
        className={'sg-bare min-w-0 flex-1 resize-none bg-transparent outline-none [field-sizing:content] ' + (r.selected ? '' : 'text-[var(--ink-muted)] line-through')}/>
    </li>)}
  </ul>;
}
