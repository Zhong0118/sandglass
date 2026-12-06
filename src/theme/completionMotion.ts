import { create } from 'zustand';

// 同一窗口里可能同时播放主视觉和完成彩带。最后一个可见动画结束后才显示接续输入。
const canvases = new Set<HTMLCanvasElement>();
export const useCompletionMotion = create<boolean>(() => false);

export function setCompletionPlaying(canvas: HTMLCanvasElement, playing: boolean) {
  if (canvases.has(canvas) === playing) return;
  if (playing) canvases.add(canvas);
  else canvases.delete(canvas);
  useCompletionMotion.setState(canvases.size > 0, true);
}
