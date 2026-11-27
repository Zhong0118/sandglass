import { useEffect } from 'react';
import { create } from 'zustand';
import { desktopBridge } from '../platform/desktop';
import { fetchLatestRelease, shouldAutoCheck, skippedVersion, type UpdateCheckResult, type UpdateInfo } from '../platform/updateService';
import { useSandglassStore } from '../store/useSandglassStore';

interface UpdateState {
  /** 有新版且没被「跳过这个版本」时才有值，用于右下角提示 */
  banner: UpdateInfo | null;
  checking: boolean;
  last: UpdateCheckResult | null;
  check: (manual: boolean) => Promise<UpdateCheckResult>;
  dismiss: () => void;
}

export const useUpdateStore = create<UpdateState>((set) => ({
  banner: null,
  checking: false,
  last: null,
  check: async (manual) => {
    set({ checking: true });
    const result = await fetchLatestRelease();
    const banner = result.status === 'available' && (manual || skippedVersion() !== result.info.version) ? result.info : null;
    set({ checking: false, last: result, banner });
    return result;
  },
  dismiss: () => set({ banner: null }),
}));

/** 主窗口专用：启动后静默查一次（至多每 20 小时一次），只在桌面端 */
export function useUpdateCheck(active: boolean) {
  const enabled = useSandglassStore((s) => s.settings.autoCheckUpdates);
  useEffect(() => {
    if (!active || !enabled || !desktopBridge.isDesktop() || !shouldAutoCheck()) return;
    const handle = window.setTimeout(() => void useUpdateStore.getState().check(false), 8000);
    return () => window.clearTimeout(handle);
  }, [active, enabled]);
}

/** 设置 › 关于与更新里「检查更新」那一行的说明文字 */
export function useUpdateStatusText() {
  const checking = useUpdateStore((s) => s.checking);
  const last = useUpdateStore((s) => s.last);
  if (checking) return '正在检查…';
  if (!last) return '只查 GitHub 上的正式发布，不会自动下载安装';
  if (last.status === 'available') return `有新版本 ${last.info.version}，下载后拖进「应用程序」覆盖即可，数据不受影响`;
  if (last.status === 'latest') return '已经是最新版本';
  return last.message;
}
