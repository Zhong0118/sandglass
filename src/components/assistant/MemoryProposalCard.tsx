import { useState } from 'react';
import { memoryLimit, useMemoryStore } from '../../assistant/memoryStore';
import { memoryProjectLabel, type MemoryDraft } from '../../domain/assistant/memory';
import type { Project } from '../../domain/types';
import { useSandglassStore } from '../../store/useSandglassStore';
import { DateField } from '../DateField';
import { Select } from '../Select';
import './assistant.css';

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
  return <form className="as-memory" onSubmit={e => { e.preventDefault(); save(); }}>
    <textarea autoFocus={!proposal} aria-label="约定正文" placeholder="例如，周报只列进展和风险" rows={2} value={text} maxLength={200} onChange={e => setText(e.target.value)}/>
    {error ? <p role="alert">{error}</p> : missing && <p data-soft>原项目已删除，换一个范围后就能保存</p>}
    <div className="as-memory-fields">
      <div><small>范围</small><Select ariaLabel="约定范围" value={projectId} onChange={setProject} placeholder="已删除项目" className="w-full"
        options={[{ value: '', label: '全局' }, ...projects.map(p => ({ value: p.id, label: memoryProjectLabel(projects, p.id), dot: p.color }))]}/></div>
      <div><small>到期日（选填）</small><DateField label="约定到期日" value={date} onChange={setDate} className="w-full"/></div>
      <div className="as-memory-actions">
        <button type="button" className="as-action" onClick={close}>{proposal ? '仅本次有效' : '取消'}</button>
        <button type="submit" className="as-primary" disabled={!text.trim() || missing}>{proposal ? '记住' : '保存约定'}</button>
      </div>
    </div>
  </form>;
}

export function MemoryProposalCard(props: Props) {
  return <section aria-label="确认工作约定" className="as-memory-card">
    <p className="as-memory-ask">把这句话记作工作约定？</p>
    <MemoryEditor {...props} proposal/>
  </section>;
}
