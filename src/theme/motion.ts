import type { Transition, Variants } from 'framer-motion';
import type { MotifKey } from '../domain/types';

/**
 * 主题动效语汇：
 * - 流沙：模块从上方轻落停稳（沉降）
 * - 银砚：短距离上浮淡入
 * - 潮汐：模块从下方柔缓浮起（托起）
 * - 星轨：模块沿短斜线利落入位（入轨）
 * - 松林：极轻快微浮，响应最短
 */
export interface ThemeMotion {
  /** 共享元素形变 */
  layout: Transition;
  /** 容器：控制子模块依次入场 */
  container: Variants;
  /** 子模块入场 */
  item: Variants;
  /** 完成反馈粒子的形态 */
  burst: 'grains' | 'ripple' | 'meteor';
}

const SPRING: [number, number, number, number] = [0.22, 1, 0.36, 1];

const sand: ThemeMotion = {
  layout: { duration: 0.28, ease: SPRING },
  container: { hidden: {}, show: { transition: { staggerChildren: 0.025, delayChildren: 0.03 } } },
  item: {
    hidden: { opacity: 0, y: -8 },
    show: { opacity: 1, y: 0, transition: { duration: 0.24, ease: SPRING } },
  },
  burst: 'grains',
};

const slate: ThemeMotion = {
  layout: { duration: 0.24, ease: SPRING },
  container: { hidden: {}, show: { transition: { staggerChildren: 0.02, delayChildren: 0.03 } } },
  item: { hidden: { opacity: 0, y: 5 }, show: { opacity: 1, y: 0, transition: { duration: 0.24, ease: SPRING } } },
  burst: 'grains',
};

const tide: ThemeMotion = {
  layout: { duration: 0.32, ease: SPRING },
  container: { hidden: {}, show: { transition: { staggerChildren: 0.03, delayChildren: 0.04 } } },
  item: {
    hidden: { opacity: 0, y: 10 },
    show: { opacity: 1, y: 0, transition: { duration: 0.28, ease: SPRING } },
  },
  burst: 'ripple',
};

const meridian: ThemeMotion = {
  layout: { duration: 0.26, ease: [0.2, 0.9, 0.25, 1] },
  container: { hidden: {}, show: { transition: { staggerChildren: 0.025, delayChildren: 0.03 } } },
  item: {
    hidden: { opacity: 0, x: -10, y: -4 },
    show: { opacity: 1, x: 0, y: 0, transition: { duration: 0.22, ease: [0.2, 0.9, 0.25, 1] } },
  },
  burst: 'meteor',
};

const forest: ThemeMotion = {
  layout: { duration: 0.22, ease: SPRING },
  container: { hidden: {}, show: { transition: { staggerChildren: 0.02 } } },
  item: { hidden: { opacity: 0, y: 4 }, show: { opacity: 1, y: 0, transition: { duration: 0.18, ease: SPRING } } },
  burst: 'grains',
};

export const THEME_MOTION: Record<MotifKey, ThemeMotion> = { sandglass: sand, slate, tide, meridian, forest };

/** 点阵数字的点形：流沙方点，潮汐 / 星轨圆点 */
export const CLOCK_ROUND: Record<MotifKey, number> = { sandglass: 0.08, slate: 0.5, tide: 0.5, meridian: 0.5, forest: 0.22 };
