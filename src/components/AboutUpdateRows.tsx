import { useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { ChangelogDialog } from './ChangelogDialog';
import { useUpdateStore } from '../hooks/useUpdateCheck';
import { desktopBridge } from '../platform/desktop';

const REPO = 'https://github.com/Zhong0118/sandglass';

export function UpdateButton({ className }: { className: string }) {
  const { checking, last, check } = useUpdateStore();
  if (last?.status === 'available') {
    return (
      <button type="button" onClick={() => void desktopBridge.openExternal(last.info.url)} className={className} style={{ color: 'var(--accent-ink)' }}>
        <ArrowUpRight size={13} />
        下载 {last.info.version}
      </button>
    );
  }
  return (
    <button type="button" disabled={checking} onClick={() => void check(true)} className={`${className} disabled:opacity-50`}>
      <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
      检查更新
    </button>
  );
}

export function AboutLinks({ className }: { className: string }) {
  // 使用指南在侧边栏和 ⌘K 里，这里不再重复
  const [changelogOpen, setChangelogOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" onClick={() => setChangelogOpen(true)} className={className}>
        更新日志
      </button>
      <ChangelogDialog open={changelogOpen} onClose={() => setChangelogOpen(false)} />
      <button type="button" onClick={() => void desktopBridge.openExternal(`${REPO}/issues/new`)} className={className}>
        反馈问题
      </button>
    </div>
  );
}

