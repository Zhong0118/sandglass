import { useState } from 'react';
import { ListChecks } from 'lucide-react';
import { useMemoryStore } from '../../assistant/memoryStore';
import { isMemoryExpired, memoryProjectLabel, memoryStatus } from '../../domain/assistant/memory';
import { useToday } from '../../hooks/useToday';
import { useSandglassStore } from '../../store/useSandglassStore';
import { Row, Toggle } from '../SettingsControls';
import { Select } from '../Select';
import { EmptyState } from '../EmptyState';
import { MemoryEditor } from './MemoryProposalCard';

export function MemorySettings({ off }: { off: boolean }) {
  const store = useMemoryStore();
  const projects = useSandglassStore(s => s.projects);
  const today = useToday();
  const [filter, setFilter] = useState('');
  // 同一时间只编辑一条，'new' 是顶部的新增表单。收起后焦点回到打开它的按钮。
  const [editing, edit] = useState<string>();
  const [closed, setClosed] = useState<string>();
  const { memories } = store;
  if (off && !memories.length) return null;
  const missing = memories.some(m => memoryStatus(m, projects, today) === 'missing_project');
  const selected = projects.find(p => 'p:' + p.id === filter);
  const shown = memories.filter(m => m.id === editing || (selected ? m.scope.kind === 'project' && m.scope.projectId === selected.id
    : filter !== 'global' || m.scope.kind === 'global'));
  function close() { setClosed(editing); edit(undefined); }
  function check(ok: boolean) {
    if (!ok) useSandglassStore.getState().showToast('约定变更未能写入本机，请重试');
  }
  function remove(id: string) {
    const index = store.memories.findIndex(m => m.id === id);
    const removed = index >= 0 ? store.memories[index] : undefined;
    if (!removed) return;
    if (!store.removeMemory(id)) return check(false);
    useSandglassStore.getState().showToast('已删除工作约定', {
      label: '撤销',
      run: () => {
        const ok = useMemoryStore.getState().restoreMemory(removed, index);
        useSandglassStore.getState().showToast(ok ? '已恢复这条工作约定' : '约定未能恢复，可能已存在或已达上限');
      },
    });
  }
  async function clear() {
    const ok = await useSandglassStore.getState().requestConfirm({
      title: '清空全部约定？', message: '将删除全局和所有项目的工作约定，保留本机对话。', danger: true, confirmLabel: '清空',
    });
    if (ok) check(store.clearMemories());
  }
  const quiet = 'text-xs text-[var(--ink-muted)] hover:text-[var(--accent-ink)]';
  return <section aria-label="工作约定与偏好" className="border-b border-[var(--hairline)]">
    <div><Row label="工作约定与偏好" hint="仅存本机，不进工作台备份，外部 MCP 不可见。提问和规划可随资料发给所选模型，手动安排始终优先">
      {!off && editing !== 'new' && <button className="sg-link" autoFocus={closed === 'new'} onClick={() => edit('new')}>新增约定</button>}
    </Row></div>
    {!!memories.length && <div className="-mt-1 flex items-center gap-4 pb-2">
      <Select ariaLabel="筛选工作约定" variant="ghost" className="-ml-1.5" menuWidth={260} value={selected || filter === 'global' ? filter : ''}
        onChange={v => { setFilter(v); setClosed(undefined); }}
        options={[{ value: '', label: '全部' }, { value: 'global', label: '全局' },
          ...projects.map(p => ({ value: 'p:' + p.id, label: memoryProjectLabel(projects, p.id), dot: p.color }))]}/>
      <span className="flex-1"/>
      {missing && <button className={quiet + ' shrink-0'} onClick={() => check(store.pruneMissingProjects(projects.map(p => p.id)))}>清理失效项</button>}
      <button className={quiet + ' shrink-0'} onClick={() => void clear()}>清空全部约定</button>
    </div>}
    {!off && editing === 'new' && <div className="border-t border-[var(--hairline)] py-3"><MemoryEditor projects={projects} close={close}
      draft={{ text: '', source: { kind: 'manual' }, scope: selected ? { kind: 'project', projectId: selected.id } : { kind: 'global' } }}/></div>}
    {shown.map(m => {
      if (m.id === editing) return <div key={m.id} className="border-t border-[var(--hairline)] py-3"><MemoryEditor id={m.id} draft={m} projects={projects} close={close}/></div>;
      const { scope, source } = m;
      const project = scope.kind === 'project' ? projects.find(p => p.id === scope.projectId) : undefined;
      const label = scope.kind === 'global' ? '全局' : memoryProjectLabel(projects, scope.projectId);
      const lost = scope.kind === 'project' && !project;
      const expired = isMemoryExpired(m, today);
      return <div key={m.id} className="flex items-start gap-5 border-t border-[var(--hairline)] py-2.5">
        <div className="min-w-0 flex-1 break-words">
          <p className={'text-[13px]' + (memoryStatus(m, projects, today) === 'active' ? '' : ' text-[var(--ink-muted)]')}>{m.text}</p>
          <p className="mt-0.5 flex gap-3 whitespace-nowrap text-xs text-[var(--ink-muted)]">
            <span className={'flex max-w-[45%] shrink-0 items-center gap-1.5' + (lost ? ' as-lapsed' : '')} title={label}>
              {project && <i className="size-[7px] shrink-0 rounded-[var(--radius-dot)]" style={{ background: project.color }}/>}
              <span className="truncate">{label}</span></span>
            {!m.enabled && <span className="shrink-0">停用</span>}
            {m.expiresOn && <span className={'shrink-0' + (expired ? ' as-lapsed' : '')}>{m.expiresOn + (expired ? ' 已过期' : ' 到期')}</span>}
            {source.kind === 'manual' ? <span>手动添加</span> : <span className="min-w-0 truncate" title={source.quote}>来自对话：{source.quote}</span>}
          </p>
        </div>
        <div className="flex h-[22px] shrink-0 items-center gap-3.5">
          <button className={quiet} autoFocus={closed === m.id} onClick={() => edit(m.id)}>编辑</button>
          <button className={quiet} onClick={() => remove(m.id)}>删除</button>
          <Toggle label={'启用约定 · ' + m.text} checked={m.enabled} onChange={() => check(store.toggleMemory(m.id))}/>
        </div>
      </div>;
    })}
    {!!memories.length && !shown.length && editing !== 'new' && <EmptyState icon={ListChecks} className="border-t border-[var(--hairline)]">这个范围还没有工作约定</EmptyState>}
  </section>;
}
