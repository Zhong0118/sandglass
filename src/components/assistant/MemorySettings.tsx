import { useState } from 'react';
import { useMemoryStore } from '../../assistant/memoryStore';
import { memoryProjectLabel, memoryStatus, type AssistantMemory } from '../../domain/assistant/memory';
import { useToday } from '../../hooks/useToday';
import { useSandglassStore } from '../../store/useSandglassStore';
import { Row, Toggle } from '../SettingsControls';
import { Select } from '../Select';
import { MemoryEditor } from './MemoryProposalCard';

export function MemorySettings({ off }: { off: boolean }) {
  const store = useMemoryStore();
  const projects = useSandglassStore(s => s.projects);
  const today = useToday();
  const [filter, setFilter] = useState('');
  const [editing, edit] = useState<AssistantMemory | 'new'>();
  const { memories } = store;
  if (off && !memories.length) return null;
  const missing = memories.some(m => memoryStatus(m, projects, today) === 'missing_project');
  const selected = projects.find(p => 'p:' + p.id === filter);
  const shown = memories.filter(m => selected ? m.scope.kind === 'project' && m.scope.projectId === selected.id
    : filter !== 'global' || m.scope.kind === 'global');
  function check(ok: boolean) {
    if (ok) edit(undefined);
    else useSandglassStore.getState().showToast('约定变更未能写入本机，请重试');
  }
  async function clear() {
    const ok = await useSandglassStore.getState().requestConfirm({
      title: '清空全部约定？', message: '将删除全局和所有项目的工作约定，保留本机对话。', danger: true, confirmLabel: '清空',
    });
    if (ok) check(store.clearMemories());
  }
  return <section aria-label="工作约定与偏好">
    <Row label="工作约定与偏好" hint="仅存本机，不进工作台备份，外部 MCP 不可见。提问和规划可随资料发给所选模型，手动安排始终优先。">
      <button className="sg-link" onClick={() => edit('new')}>新增约定</button>
    </Row>
    {!!memories.length && <div className="flex flex-wrap items-center gap-3 pb-2">
      <div className="w-44"><Select ariaLabel="筛选工作约定" value={selected || filter === 'global' ? filter : ''} onChange={setFilter}
        options={[{ value: '', label: '全部' }, { value: 'global', label: '全局' },
          ...projects.map(p => ({ value: 'p:' + p.id, label: memoryProjectLabel(projects, p.id), dot: p.color }))]}/></div>
      {missing && <button className="sg-link" onClick={() => check(store.pruneMissingProjects(projects.map(p => p.id)))}>清理失效项</button>}
      <button className="sg-link" onClick={() => void clear()}>清空全部约定</button>
    </div>}
    {editing && <MemoryEditor key={editing === 'new' ? 'new' : editing.id} projects={projects} close={() => edit(undefined)}
      id={editing === 'new' ? undefined : editing.id} draft={editing === 'new' ? { text: '', source: { kind: 'manual' },
        scope: selected ? { kind: 'project', projectId: selected.id } : { kind: 'global' } } : editing}/>}
    {shown.map(m => {
      const { scope, source } = m;
      const status = memoryStatus(m, projects, today);
      const label = scope.kind === 'global' ? '全局' : memoryProjectLabel(projects, scope.projectId);
      return <div key={m.id} className="flex flex-wrap items-center gap-3 border-t border-[var(--hairline)] py-2 text-xs">
        <div className="min-w-40 flex-1 break-all">
          <p className="text-[13px]">{m.text}</p>
          <p className="text-[var(--ink-muted)]">{[label, !m.enabled && '停用', status === 'expired' && '已过期',
            m.expiresOn && m.expiresOn + ' 到期', source.kind === 'manual' ? '手动添加' : '来自对话：' + source.quote.slice(0, 48)].filter(Boolean).join(' · ')}</p>
        </div>
        <Toggle label={'启用约定 · ' + m.text} checked={m.enabled} onChange={() => check(store.toggleMemory(m.id))}/>
        <button className="sg-link" onClick={() => edit(m)}>编辑</button>
        <button className="sg-link" onClick={() => check(store.removeMemory(m.id))}>删除</button>
      </div>;
    })}
  </section>;
}
