import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, X } from 'lucide-react';
import { useUpdateStore } from '../hooks/useUpdateCheck';
import { desktopBridge } from '../platform/desktop';
import { APP_VERSION, skipVersion } from '../platform/updateService';

/** 有新版时右下角的小卡片：不打断，不自动消失 */
export function UpdateBanner() {
  const banner = useUpdateStore((s) => s.banner);
  const dismiss = useUpdateStore((s) => s.dismiss);
  return (
    <AnimatePresence>
      {banner && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          className="fixed bottom-5 right-5 z-[60] w-[300px] rounded-[var(--radius-md)] p-4 text-xs"
          style={{ background: 'var(--bg-elevated)', border: '1px solid var(--hairline)', boxShadow: 'var(--shadow-pop)' }}
        >
          <button type="button" onClick={dismiss} aria-label="关闭" className="absolute right-2 top-2 rounded p-1 hover:bg-[var(--bg-hover)]" style={{ color: 'var(--ink-muted)' }}>
            <X size={13} />
          </button>
          <div className="text-[13px] font-semibold" style={{ color: 'var(--ink-primary)' }}>
            流沙 {banner.version} 可以更新了
          </div>
          <div className="font-mono-num mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            当前 {APP_VERSION}
          </div>
          {banner.summary && (
            <p className="mt-2 line-clamp-3 whitespace-pre-line leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {banner.summary}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void desktopBridge.openExternal(banner.url)}
              className="px-btn-primary inline-flex h-7 items-center gap-1 rounded-[var(--radius-btn)] px-3 font-semibold"
              style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
            >
              去下载
              <ArrowUpRight size={12} />
            </button>
            <button
              type="button"
              onClick={() => {
                skipVersion(banner.version);
                dismiss();
              }}
              className="h-7 rounded-[var(--radius-btn)] px-2 hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--ink-muted)' }}
            >
              跳过这个版本
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
