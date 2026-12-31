import { useSandglassStore } from '../store/useSandglassStore';
import { desktopBridge } from './desktop';

export async function copyAiPrompt(label: string, fileName: string, prompt: string) {
  const { showToast } = useSandglassStore.getState();
  try {
    await navigator.clipboard.writeText(prompt);
    showToast(`已复制${label} AI 提示词，可粘贴给任意 AI`);
  } catch {
    try {
      if (!await desktopBridge.saveTextFile(fileName, prompt)) return false;
      showToast(`已保存${label} AI 提示词`);
    } catch (error) {
      showToast('保存 AI 提示词失败：' + String(error));
      return false;
    }
  }
  return true;
}
