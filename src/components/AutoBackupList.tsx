import { useCallback, useEffect, useState } from 'react';
import { History, RotateCcw, Archive } from 'lucide-react';
import { backupService, describeBackup, type BackupEntry } from '../platform/backupService';
import { useSandglassStore } from '../store/useSandglassStore';
import { EmptyState } from './EmptyState';

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** 设置 › 桌面与数据：自动备份列表，点「恢复」回到那一刻的数据 */
export function AutoBackupList({ buttonClassName }: { buttonClassName: string }) {
  const importSnapshot = useSandglassStore((s) => s.importSnapshot);
  const requestConfirm = useSandglassStore((s) => s.requestConfirm);
  const showToast = useSandglassStore((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<BackupEntry[] | null>(null);

  const refresh = useCallback(() => {
    backupService
      .list()
      .then(setEntries)
      .catch(() => setEntries([]));
  }, []);

  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  const restore = async (entry: BackupEntry) => {
    const { kind, when } = describeBackup(entry.name);
    const ok = await requestConfirm({
      title: `恢复到 ${when} 的数据？`,
      message: `用这份「${kind}」备份覆盖当前全部项目、任务、专注记录、笔记与复盘。恢复前会先给当前数据再存一份，选错了还能换回来。`,
      confirmLabel: '恢复',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await importSnapshot(await backupService.read(entry.name));
      showToast(res.ok ? `已恢复到 ${when} 的数据` : `恢复失败：${res.error}`);
    } catch {
      showToast('恢复失败：备份文件无法读取');
    }
    refresh();
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className={buttonClassName} aria-expanded={open}>
        <History size={13} />
        {open ? '收起' : '查看与恢复'}
      </button>
      {open && (
        <div
          className="w-[340px] overflow-hidden rounded-[var(--radius-md)]"
          style={{ border: '1px solid var(--hairline)', background: 'var(--bg-surface)' }}
        >
          {entries === null ? (
            <p className="px-3 py-2.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              读取中…
            </p>
          ) : entries.length === 0 ? (
            <EmptyState icon={Archive} className="px-3">
              还没有自动备份。每天第一次打开流沙时会自动存一份。
            </EmptyState>
          ) : (
            entries.map((e) => {
              const { kind, when } = describeBackup(e.name);
              return (
                <div key={e.name} className="sg-row flex items-center gap-2 px-3 py-2 text-xs">
                  <span className="num w-[78px] shrink-0" style={{ color: 'var(--ink-primary)' }}>
                    {when}
                  </span>
                  <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--ink-secondary)' }}>
                    {kind}
                  </span>
                  <span className="num shrink-0 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    {formatSize(e.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void restore(e)}
                    className="flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--accent-ink)' }}
                  >
                    <RotateCcw size={11} />
                    恢复
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
