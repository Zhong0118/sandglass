import { useEffect, useState } from 'react';
import { History, RotateCcw, Archive, Save } from 'lucide-react';
import { backupService, describeBackup, RESTORE_ACTIVE_TIMER, type BackupEntry } from '../platform/backupService';
import { useSandglassStore } from '../store/useSandglassStore';
import { timerIsActive } from '../platform/timerService';
import { EmptyState } from './EmptyState';

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** 设置 › 桌面与数据：手动备份与本地恢复列表 */
export function AutoBackupList({ buttonClassName }: { buttonClassName: string }) {
  const importSnapshot = useSandglassStore((s) => s.importSnapshot);
  const requestConfirm = useSandglassStore((s) => s.requestConfirm);
  const showToast = useSandglassStore((s) => s.showToast);
  const createManualBackup = useSandglassStore((s) => s.createManualBackup);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [entries, setEntries] = useState<BackupEntry[] | null>(null);
  const [listError, setListError] = useState('');

  useEffect(() => {
    if (!open) return;
    let current = true;
    setListError('');
    backupService.list().then(
      (list) => { if (current) setEntries(list); },
      (err) => { if (current) setListError(`读取备份列表失败：${err instanceof Error ? err.message : String(err)}`); },
    );
    return () => { current = false; };
  }, [open, revision]);

  const save = async () => {
    setSaving(true);
    try {
      await createManualBackup();
      showToast('已保存手动备份');
      setRevision((v) => v + 1);
    } catch (err) {
      showToast(`手动备份失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const restore = async (entry: BackupEntry) => {
    if (timerIsActive(useSandglassStore.getState().timer)) {
      showToast(RESTORE_ACTIVE_TIMER);
      return;
    }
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
    setRevision((v) => v + 1);
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-1">
        <button type="button" onClick={() => void save()} disabled={saving} className={buttonClassName}>
          <Save size={13} />
          {saving ? '正在备份…' : '立即备份'}
        </button>
        <button type="button" onClick={() => setOpen((v) => !v)} className={buttonClassName} aria-expanded={open}>
          <History size={13} />
          {open ? '收起' : '查看与恢复'}
        </button>
      </div>
      {open && (
        <div
          className="max-h-72 w-[360px] max-w-full overflow-y-auto rounded-[var(--radius-md)]"
          style={{ border: '1px solid var(--hairline)', background: 'var(--bg-surface)' }}
        >
          {listError || entries === null ? (
            <p className="px-3 py-2.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              {listError || '读取中…'}
            </p>
          ) : entries.length === 0 ? (
            <EmptyState icon={Archive} className="px-3">
              还没有本地备份。点「立即备份」保存当前数据。
            </EmptyState>
          ) : (
            entries.map((e) => {
              const { kind, when } = describeBackup(e.name);
              return (
                <div key={e.name} className="sg-row flex items-center gap-2 px-3 py-2 text-xs">
                  <span className="num shrink-0" style={{ color: 'var(--ink-primary)' }}>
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
