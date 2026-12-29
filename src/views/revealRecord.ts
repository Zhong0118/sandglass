import { useSandglassStore } from '../store/useSandglassStore';

// 目标页完成筛选、翻页和展开后再定位。同名记录按 ID 区分。
export function revealRecord(target: { id: string }) {
  if (useSandglassStore.getState().pendingRow !== target) return;
  const link = document.getElementById('record-' + target.id);
  if (!link) return;
  useSandglassStore.setState({ pendingRow: undefined });
  link.dataset.located = '';
  link.addEventListener('blur', () => { delete link.dataset.located; }, { once: true });
  link.focus({ preventScroll: true });
  link.scrollIntoView?.({ block: 'center', inline: 'nearest' });
}
