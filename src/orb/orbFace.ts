import type { TimerSnapshot } from '../domain/types';
import { timerElapsedSeconds, timerIsActive } from '../platform/timerService';
import { formatHoursShort } from '../utils/date';

/** 小条上显示什么：专注中是剩余分钟 + 进度（正计时是已过分钟），不专注时是今天已专注的时长 */
export type OrbFace =
  | { kind: 'idle'; text: string; label: string }
  | { kind: 'focus'; minutes: number; progress: number; paused: boolean; label: string };

export function orbFace(timer: TimerSnapshot, focusMinutes: number, now = Date.now()): OrbFace {
  if (!timerIsActive(timer, now)) {
    const text = formatHoursShort(focusMinutes);
    return { kind: 'idle', text, label: `今天已专注 ${text}` };
  }
  const elapsed = timerElapsedSeconds(timer, now);
  const paused = !timer.running;
  if (timer.mode === 'stopwatch') {
    const minutes = Math.floor(elapsed / 60);
    // 正计时没有终点：进度按一小时走满一次
    return { kind: 'focus', minutes, progress: (elapsed % 3600) / 3600, paused, label: `${paused ? '已暂停，' : '正计时，'}已过 ${minutes} 分钟` };
  }
  const target = Math.max(1, timer.targetSeconds);
  const remaining = Math.max(0, target - elapsed);
  const minutes = Math.ceil(remaining / 60);
  return {
    kind: 'focus',
    minutes,
    progress: Math.min(1, elapsed / target),
    paused,
    label: `${paused ? '已暂停，' : '专注中，'}还剩 ${minutes} 分钟`,
  };
}

/** 按下后移动超过这么多像素算拖动，不算点击 */
export const ORB_DRAG_THRESHOLD = 4;
