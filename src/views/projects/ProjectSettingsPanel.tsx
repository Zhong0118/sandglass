import { useState } from 'react';
import { FolderOpen, Link2, Trash2, X } from 'lucide-react';
import { ProjectTagMenu } from '../../components/ProjectTagPicker';
import { LINK_KIND_LABEL, type Project, type ProjectLink } from '../../domain/types';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';
import { COLOR_PRESETS, openLocalPath } from './shared';

/** 「资料与设置」：名称、颜色、分类、日期、服务对象、停手现场与说明；本地路径与外部链接；删除项目 */
export function ProjectSettingsPanel({ project }: { project: Project }) {
  const {
    updateProject,
    deleteProject,
    addProjectLink,
    removeProjectLink,
    addLocalResource,
    removeLocalResource,
    showToast,
  } = useSandglassStore();

  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkKind, setLinkKind] = useState<ProjectLink['kind']>('repo');
  const [pathLabel, setPathLabel] = useState('');
  const [pathValue, setPathValue] = useState('');
  const [pathKind, setPathKind] = useState<'folder' | 'file'>('folder');

  const handleOpenLocalPath = openLocalPath;

  const handlePickNativePath = async (directory: boolean) => {
    const picked = await desktopBridge.pickLocalPath(directory);
    if (picked) {
      setPathValue(picked);
      setPathKind(directory ? 'folder' : 'file');
      if (!pathLabel) {
        setPathLabel(picked.split('/').pop() || (directory ? '本地目录' : '本地文件'));
      }
    } else {
      showToast('浏览器预览模式下请直接粘贴本机路径；打包后的桌面端支持原生系统选择器');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-10 pt-2 xl:grid-cols-2">
      {/* Project Identity & Resume Context */}
      <div
        className="sg-l2"
      >
        <h3 className="sg-section-title mb-3.5">项目信息与服务对象</h3>
        <div className="flex flex-col gap-3 text-xs">
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              项目颜色
            </label>
            <div className="flex flex-wrap gap-2 py-1">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => void updateProject(project.id, { color: c })}
                  aria-label={`改用颜色 ${c}`}
                  aria-pressed={project.color === c}
                  className="h-5 w-5 rounded-[var(--radius-sm)]"
                  style={{
                    background: c,
                    boxShadow:
                      project.color === c ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent)' : 'none',
                  }}
                />
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              项目名称
            </label>
            <input
              value={project.title}
              onChange={(e) => void updateProject(project.id, { title: e.target.value })}
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
          </div>
          <div>
            <span className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              分类（首页按它筛选）
            </span>
            <div className="flex">
              <ProjectTagMenu projectId={project.id} tag={project.tag} />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              服务对象 / 投稿目标（为谁做、交给谁）
            </label>
            <input
              value={project.stakeholder}
              onChange={(e) =>
                void updateProject(project.id, { stakeholder: e.target.value })
              }
              placeholder="例如：星辰制造企业（客户交付）/ NeurIPS 2026 投稿 / 课题组内部"
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-xs outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
                起始日期
              </label>
              <input
                type="date"
                value={project.startDate}
                onChange={(e) =>
                  void updateProject(project.id, { startDate: e.target.value })
                }
                className="font-mono-num w-full rounded-[var(--radius-md)] px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
            </div>
            <div>
              <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
                目标截止日期
              </label>
              <input
                type="date"
                value={project.deadline ?? ''}
                onChange={(e) =>
                  void updateProject(project.id, { deadline: e.target.value || null })
                }
                className="font-mono-num w-full rounded-[var(--radius-md)] px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              上次停手位置 / 切入现场备忘
            </label>
            <textarea
              value={project.resumeNote}
              onChange={(e) =>
                void updateProject(project.id, { resumeNote: e.target.value })
              }
              rows={2}
              placeholder="写下上次停在哪里，下次切回本项目一秒进入状态…"
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-xs leading-relaxed outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--ink-muted)' }}>
              项目说明
            </label>
            <textarea
              value={project.description}
              onChange={(e) =>
                void updateProject(project.id, { description: e.target.value })
              }
              rows={2}
              className="w-full rounded-[var(--radius-md)] px-3 py-2 text-xs leading-relaxed outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
          </div>

          <div
            className="mt-4 flex items-center justify-between gap-3 rounded-[var(--radius-md)] px-3 py-2.5"
            style={{ border: '1px solid var(--danger-soft)' }}
          >
            <span style={{ color: 'var(--ink-muted)' }}>删除项目后，关联任务保留为「无项目」</span>
            <button
              type="button"
              onClick={() => void deleteProject(project.id)}
              className="flex shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--danger-soft)]"
              style={{ color: 'var(--danger)' }}
            >
              <Trash2 size={13} />
              删除项目
            </button>
          </div>
        </div>
      </div>

      {/* Local File/Folder Bindings + External Links */}
      <div className="flex flex-col gap-4">
        {/* Local Paths */}
        <div
          className="sg-l2 pb-5"
          style={{ borderBottom: '1px solid var(--hairline)' }}
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="sg-section-title flex items-center gap-1.5">
              <FolderOpen size={15} style={{ color: 'var(--ink-muted)' }} />
              绑定的本地目录与文件
            </h3>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void handlePickNativePath(true)}
                className="rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
              >
                选目录
              </button>
              <button
                type="button"
                onClick={() => void handlePickNativePath(false)}
                className="rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-secondary)' }}
              >
                选文件
              </button>
            </div>
          </div>

          <div className="mb-3 flex flex-col gap-1.5">
            {project.localPaths.map((lp) => (
              <div
                key={lp.id}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2 text-xs"
                style={{ background: 'var(--badge-bg)' }}
              >
                <button
                  type="button"
                  onClick={() => void handleOpenLocalPath(lp.path)}
                  className="min-w-0 flex-1 text-left hover:text-[var(--accent-ink)]"
                >
                  <div className="font-semibold">{lp.label}</div>
                  <div className="font-mono-num truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    {lp.path}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void removeLocalResource(project.id, lp.id)}
                  className="rounded p-1 hover:bg-[var(--danger-soft)]"
                  style={{ color: 'var(--danger)' }}
                  aria-label="解绑路径"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pathValue.trim()) return;
              void addLocalResource(project.id, {
                label: pathLabel || pathValue.split('/').pop() || '本地目录',
                path: pathValue,
                kind: pathKind,
              });
              setPathLabel('');
              setPathValue('');
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_minmax(0,1fr)_auto]"
          >
            <input
              value={pathLabel}
              onChange={(e) => setPathLabel(e.target.value)}
              placeholder="名称（如代码仓）"
              className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            <input
              value={pathValue}
              onChange={(e) => setPathValue(e.target.value)}
              placeholder="~/Projects/my-repo 或绝对路径"
              className="font-mono-num rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
              style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
            />
            <button
              type="submit"
              className="px-btn-primary rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
              style={{ background: 'var(--accent)' }}
            >
              绑定
            </button>
          </form>
        </div>

        {/* External Links */}
        <div
          className="sg-l2 pb-5"
          style={{ borderBottom: '1px solid var(--hairline)' }}
        >
          <h3 className="sg-section-title mb-3 flex items-center gap-1.5">
            <Link2 size={15} style={{ color: 'var(--ink-muted)' }} />
            关联外部链接
          </h3>

          <div className="mb-3 flex flex-col gap-1.5">
            {project.links.map((lnk) => (
              <div
                key={lnk.id}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2 text-xs"
                style={{ background: 'var(--badge-bg)' }}
              >
                <button
                  type="button"
                  onClick={() => void desktopBridge.openExternal(lnk.url)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-[var(--accent-ink)]"
                >
                  <span
                    className="shrink-0 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}
                  >
                    {LINK_KIND_LABEL[lnk.kind]}
                  </span>
                  <span className="truncate font-semibold">{lnk.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void removeProjectLink(project.id, lnk.id)}
                  className="rounded p-1 hover:bg-[var(--danger-soft)]"
                  style={{ color: 'var(--danger)' }}
                  aria-label="删除链接"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!linkUrl.trim()) return;
              void addProjectLink(project.id, {
                label: linkLabel || linkUrl,
                url: linkUrl,
                kind: linkKind,
              });
              setLinkLabel('');
              setLinkUrl('');
            }}
            className="flex flex-col gap-2"
          >
            <div className="flex flex-wrap gap-1">
              {(['repo', 'doc', 'paper', 'env', 'other'] as ProjectLink['kind'][]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setLinkKind(k)}
                  className="rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    background: linkKind === k ? 'var(--accent-soft)' : 'var(--badge-bg)',
                    color: linkKind === k ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  }}
                >
                  {LINK_KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_minmax(0,1fr)_auto]">
              <input
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="链接名称"
                className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
              <input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://github.com/..."
                className="font-mono-num rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs outline-none"
                style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
              />
              <button
                type="submit"
                className="px-btn-primary rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
                style={{ background: 'var(--accent)' }}
              >
                添加
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
