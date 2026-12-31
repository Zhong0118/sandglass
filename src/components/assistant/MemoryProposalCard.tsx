import { useState } from 'react';
import { memoryLimit, useMemoryStore } from '../../assistant/memoryStore';
import { memoryProjectLabel, type MemoryDraft } from '../../domain/assistant/memory';
import type { Project } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { DateField } from '../DateField';
import { Select } from '../Select';

type Props = { draft: MemoryDraft; projects: Project[]; close: () => void };

export function MemoryEditor({ draft, projects, close, proposal, id }: Props & { proposal?: boolean; id?: string }) {
  const [text, setText] = useState(draft.text);
  const [projectId, setProject] = useState(draft.scope.kind === 'project' ? draft.scope.projectId : '');
  const [date, setDate] = useState(draft.expiresOn ?? '');
  const [error, fail] = useState('');
  const missing = !!projectId && !projects.some(p => p.id === projectId);
  function save() {
    const store = useMemoryStore.getState();
    if (!id && store.memories.length >= memoryLimit) return fail('最多保存 ' + memoryLimit + ' 条约定，请先删除不再需要的条目');
    const fields: Omit<MemoryDraft, 'source'> = {
      text, scope: projectId ? { kind: 'project', projectId } : { kind: 'global' }, expiresOn: date || undefined,
    };
    if (!(id ? store.updateMemory(id, fields) : store.addMemory({ ...fields, source: draft.source }))) {
      fail('约定未能写入本机，请重试');
      return;
    }
    if (proposal) useSandglassStore.getState().showToast('已记住，可在「设置 › 项目助理」管理');
    close();
  }
  return <form className="space-y-2 py-2 text-xs" onSubmit={e => { e.preventDefault(); save(); }}>
    <textarea className="sg-field w-full rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--bg-field)] p-2"
      aria-label="约定正文" placeholder="例如，周报只列进展和风险" rows={2} value={text} maxLength={200} onChange={e => setText(e.target.value)}/>
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-36"><Select ariaLabel="约定范围" value={projectId} onChange={setProject} placeholder="已删除项目"
        options={[{ value: '', label: '全局' }, ...projects.map(p => ({ value: p.id, label: memoryProjectLabel(projects, p.id), dot: p.color }))]}/></div>
      <span>到期日（选填）</span><DateField label="约定到期日" value={date} onChange={setDate} className="w-40"/>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="flex items-center justify-end gap-3">
      <button type="button" className="sg-link" onClick={close}>{proposal ? '仅本次有效' : '取消'}</button>
      <button type="submit" className={proposal ? 'as-primary' : 'sg-link'} disabled={!text.trim() || missing}>{proposal ? '记住' : '保存约定'}</button>
    </div>
  </form>;
}

export function MemoryProposalCard(props: Props) {
  return <section aria-label="确认工作约定" className="mt-3 border-t border-[var(--hairline)] pt-3 text-sm">
    把这句话记作工作约定？
    <MemoryEditor {...props} proposal/>
  </section>;
}
