/**
 * 性能基线用的大数据（F20）：20 个项目、2000 个任务、300 篇笔记、1 万条专注记录，外加半年的复盘。
 * 只在 `vite build --mode perf` 的浏览器预览里、地址带 `?perf` 时加载；不保存，不碰已有数据。
 * 每次生成的数据都一样（固定种子），改版前后用同一份数据比。
 */
import { shiftIso, todayIso } from '../utils/date';
import type { DailyReview, FocusSession, NoteItem, Project, SandglassSnapshot, Task } from '../domain/types';
import { createSeedSnapshot } from './seed';

const PROJECTS = 20;
const TASKS_PER_PROJECT = 100;
const NOTES = 300;
const SESSIONS = 10_000;
const PHRASES = [
  '这一轮实验把学习率从 3e-4 降到 1e-4，验证集损失更平稳',
  '和导师讨论后决定先补消融实验，再改方法一节',
  '数据清洗脚本跑完，剩下 2% 的样本标签有冲突，需要人工看',
  '复现论文里的表 3，差了 1.2 个点，怀疑是预处理不同',
  '接口联调发现分页参数在第二页之后丢失，已经提了修复',
  '周会上确认交付范围，先做导出和权限两块',
  '读完三篇相关工作，整理出两条和我们方法的区别',
  '采样步数从 50 降到 40，速度快了 20%，指标几乎不变',
];
const REASONS = ['切微信回消息', '查资料走神', '排查环境依赖', '被叫去开会', '刷手机'];

export function createPerfSnapshot(now = new Date()): SandglassSnapshot {
  const snap = createSeedSnapshot(now);
  const today = todayIso(now);
  const ts = now.getTime();
  const day = 86_400_000;
  let seed = 7;
  /** 固定种子的伪随机，0..1 */
  const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const text = (n: number) => Array.from({ length: n }, () => pick(PHRASES)).join('。') + '。';

  const base = snap.projects[0];
  const baseTask = snap.tasks[0];
  const projects: Project[] = [];
  const tasks: Task[] = [];
  for (let i = 0; i < PROJECTS; i++) {
    const id = `perf-p${i}`;
    const milestones = Array.from({ length: 4 + (i % 3) }, (_, j) => ({
      id: `${id}-m${j}`,
      title: `阶段${j + 1}：${['调研', '实现', '实验', '写作', '修改', '收尾'][j]}`,
      startDate: shiftIso(today, j * 20 - 60),
      date: shiftIso(today, j * 20 - 41),
      done: j < 3,
      goal: j < 3 ? text(1) : '',
      summary: j < 3 ? text(3) : '',
    }));
    projects.push({
      ...base,
      id,
      title: `项目 ${i + 1} · ${['论文', '系统开发', '课程', '基金申请', '开源插件'][i % 5]}`,
      color: ['#5b7a2e', '#8a4f8a', '#3d6b8c', '#b5651d', '#2e7d6b', '#a03c3c', '#6b5b95', '#c08a1e'][i % 8],
      status: i >= 16 ? 'done' : i === 15 ? 'blocked' : 'active',
      blockedReason: i === 15 ? '等合作方给数据' : '',
      blockedFollowUpDate: null,
      pinned: false,
      milestones,
      deliverables: milestones.map((m, j) => ({
        ...base.deliverables[0],
        materialRefs: [],
        criteria: [],
        statusHistory: [],
        id: `${id}-d${j}`,
        milestoneId: m.id,
        title: `交付物 ${j + 1}`,
        status: j < 2 ? 'delivered' : j === 2 ? 'review' : 'in_progress',
        outcomeNote: j < 2 ? text(2) : '',
        targetDate: m.date,
      })),
      localPaths: [],
      links: [],
      startDate: shiftIso(today, -60),
      deadline: shiftIso(today, 60 + i),
    });
    for (let t = 0; t < TASKS_PER_PROJECT; t++) {
      const done = t % 5 < 3;
      tasks.push({
        ...baseTask,
        id: `${id}-t${t}`,
        title: `P${i + 1} ${['整理', '实现', '复现', '撰写', '核对'][t % 5]}第 ${t + 1} 项：${pick(PHRASES).slice(0, 14)}`,
        notes: t % 4 === 0 ? text(2) : '',
        projectId: id,
        milestoneId: milestones[t % milestones.length].id,
        deliverableId: null,
        done,
        completedAt: done ? ts - Math.floor(rand() * 180) * day : null,
        boardStatus: done ? 'done' : (['todo', 'doing', 'review'] as const)[t % 3],
        dueDate: t % 4 === 0 ? shiftIso(today, (t % 40) - 20) : null,
        scheduledDate: t % 25 === 0 ? today : null,
        scheduledStart: null,
        scheduledEnd: null,
        isFocus: false,
        waitingFor: null,
        followUpDate: null,
        deferCount: 0,
        subtasks: [],
        createdAt: ts - (200 - t) * day,
        updatedAt: ts - t * day,
      });
    }
  }

  const notes: NoteItem[] = Array.from({ length: NOTES }, (_, n) => ({
    ...snap.notes[0],
    id: `perf-n${n}`,
    title: `笔记 ${n + 1}：${pick(PHRASES).slice(0, 12)}`,
    content: Array.from({ length: 6 + (n % 10) }, () => text(4)).join('\n\n'),
    projectId: `perf-p${n % PROJECTS}`,
    refs: [],
    createdAt: ts - n * day,
    updatedAt: ts - n * day,
  }));

  const sessions: FocusSession[] = Array.from({ length: SESSIONS }, (_, k) => {
    const task = tasks[Math.floor(rand() * tasks.length)];
    const minutes = 15 + Math.floor(rand() * 76);
    const end = ts - Math.floor(rand() * 365) * day - Math.floor(rand() * 10) * 3_600_000;
    const reasons = rand() < 0.15 ? [pick(REASONS)] : [];
    return {
      id: `perf-s${k}`,
      taskId: task.id,
      projectId: task.projectId,
      taskTitle: task.title,
      mode: 'pomodoro',
      durationMinutes: minutes,
      distractions: reasons.length,
      distractionReasons: reasons,
      startedAt: end - minutes * 60_000,
      endedAt: end,
    };
  });

  const dailyReviews: DailyReview[] = Array.from({ length: 180 }, (_, d) => ({
    date: shiftIso(today, -d - 1),
    winNote: text(1),
    blockerNote: d % 3 === 0 ? text(1) : '',
    nextStepNote: text(1),
    mood: 1 + (d % 5),
    emotions: [],
    updatedAt: ts - (d + 1) * day,
  }));

  return { ...snap, projects, tasks, notes, focusSessions: sessions, dailyReviews, settings: { ...snap.settings, onboarded: true } };
}
