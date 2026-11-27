import { useState } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '../../components/Dialog';
import { ProjectTagChips } from '../../components/ProjectTagPicker';
import { templateDays } from '../../domain/projectTemplates';
import { useSandglassStore } from '../../store/useSandglassStore';
import { shiftIso, todayIso } from '../../utils/date';
import { COLOR_PRESETS } from './shared';

/** 新建项目：名称、服务对象、说明、阶段模板（预览排出的阶段与总天数）、分类、起止日期、轨道色 */
export function CreateProjectDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: () => void }) {
  const addProject = useSandglassStore((s) => s.addProject);
  const projectTags = useSandglassStore((s) => s.settings.projectTags);
  const projectTemplates = useSandglassStore((s) => s.settings.projectTemplates);

  const [newTitle, setNewTitle] = useState('');
  const [newStakeholder, setNewStakeholder] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTag, setNewTag] = useState(() => useSandglassStore.getState().settings.projectTags[0] ?? '');
  const [newColor, setNewColor] = useState(COLOR_PRESETS[0]);
  const [newStart, setNewStart] = useState(todayIso());
  const [newDeadline, setNewDeadline] = useState(shiftIso(todayIso(), 21));
  const [newTemplateId, setNewTemplateId] = useState<string | null>(() => useSandglassStore.getState().settings.projectTemplates[0]?.id ?? null);
  const newTemplate = projectTemplates.find((t) => t.id === newTemplateId) ?? null;

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await addProject({
      title: newTitle,
      stakeholder: newStakeholder,
      description: newDesc,
      tag: newTag,
      color: newColor,
      startDate: newStart,
      deadline: newDeadline || null,
      templateId: newTemplate?.id ?? null,
    });
    setNewTitle('');
    setNewStakeholder('');
    setNewDesc('');
    onClose();
    onCreated?.();
  };

  return (
    <Dialog open={open} onClose={onClose} size="md" ariaLabel="新建项目">
      <form onSubmit={(e) => void handleCreateProject(e)} className="flex flex-col">
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <span className="font-mono-num text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
            NEW PROJECT
          </span>
          <button type="button" onClick={onClose} aria-label="关闭弹窗">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-4 px-6 pb-5 pt-1 text-xs">
          <div>
            <input
              required
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="长期项目名称，如：多 Agent 协作论文、某企业 CRM 开发"
              className="w-full bg-transparent text-[18px] font-bold tracking-tight outline-none focus-visible:outline-none"
              style={{ color: 'var(--ink-primary)' }}
            />
            <input
              value={newStakeholder}
              onChange={(e) => setNewStakeholder(e.target.value)}
              placeholder="服务对象 / 投稿目标（可选），如：星辰制造企业 / NeurIPS 2026"
              className="mt-2 w-full rounded-[var(--radius-md)] px-3 py-2 text-xs outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              rows={2}
              placeholder="项目目标与交付范围…"
              className="mt-2 w-full resize-none bg-transparent text-xs leading-relaxed outline-none focus-visible:outline-none"
              style={{ color: 'var(--ink-secondary)' }}
            />
          </div>

          <div className="flex flex-col gap-3 pt-3" style={{ borderTop: '1px solid var(--hairline)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: 'var(--ink-muted)' }}>阶段模板</span>
              <div className="flex flex-wrap gap-1.5">
                {[...projectTemplates.map((t) => ({ id: t.id as string | null, name: t.name })), { id: null, name: '不用模板' }].map((tpl) => {
                  const on = (newTemplate?.id ?? null) === tpl.id;
                  return (
                    <button
                      key={tpl.id ?? '__none'}
                      type="button"
                      onClick={() => setNewTemplateId(tpl.id)}
                      aria-pressed={on}
                      className="rounded-[var(--radius-sm)] px-2.5 py-1 font-medium"
                      style={{ background: on ? 'var(--accent-soft)' : 'var(--badge-bg)', color: on ? 'var(--accent-ink)' : 'var(--ink-secondary)' }}
                    >
                      {tpl.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="-mt-1 text-right text-[11px] leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
              {newTemplate && newTemplate.phases.length > 0 ? (
                <>
                  {newTemplate.phases.map((p, i) => (
                    <span key={i}>
                      {i > 0 && <span className="mx-1 opacity-50">→</span>}
                      {p.title}
                      <span className="font-mono-num opacity-70"> {p.days}天</span>
                    </span>
                  ))}
                  <span className="font-mono-num"> · 共 {templateDays(newTemplate)} 天</span>
                </>
              ) : (
                '不预设阶段，建好后在「阶段与交付」里自己加'
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: 'var(--ink-muted)' }}>分类标签</span>
              <ProjectTagChips value={projectTags.includes(newTag) ? newTag : ''} onChange={setNewTag} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>起始日期</label>
                <input
                  type="date"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                />
              </div>
              <div>
                <label className="mb-1 block" style={{ color: 'var(--ink-muted)' }}>截止日期</label>
                <input
                  type="date"
                  value={newDeadline}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  className="font-mono-num w-full rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--ink-muted)' }}>轨道色</span>
              <div className="flex gap-2">
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewColor(c)}
                    className="h-5 w-5 rounded-[var(--radius-sm)]"
                    style={{
                      background: c,
                      boxShadow: newColor === c ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent)' : 'none',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div
          className="flex justify-end gap-2 px-6 py-3.5"
          style={{ borderTop: '1px solid var(--hairline)', background: 'var(--bg-elevated)' }}
        >
          <button type="button" onClick={onClose} className="rounded-[var(--radius-sm)] px-3.5 py-1.5 text-xs">
            取消
          </button>
          <button
            type="submit"
            className="px-btn-primary rounded-[var(--radius-sm)] px-4 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
            style={{ background: 'var(--accent)' }}
          >
            创建项目
          </button>
        </div>
      </form>
    </Dialog>
  );
}
