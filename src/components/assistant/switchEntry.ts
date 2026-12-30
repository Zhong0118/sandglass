import { useAssistant } from '../../assistant/state';
import { timerIsActive } from '../../platform/timerService';
import { useSandglassStore } from '../../store/useSandglassStore';

/** 顶栏与悬浮互换。专注中形象照常留在顶部，结束后才按新位置显示 */
export function switchEntry() {
  const { prefs, visible, update } = useAssistant.getState();
  const { timer, showToast } = useSandglassStore.getState();
  const entry = prefs.entry === 'float' ? 'header' : 'float';
  if (!update({ entry })) showToast('本机设置未写入，仅本次有效');
  else if (timerIsActive(timer)) showToast(entry === 'float' ? '专注结束后改为悬浮' : '专注结束后留在顶栏');
  else if (visible) showToast(entry === 'float' ? '收起后悬浮在页面上' : '收起后停在顶栏');
}
