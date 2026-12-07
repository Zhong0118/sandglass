/**
 * 开发用的大数据集：模拟用了几个月之后的样子（16 个项目、近 300 个任务、长标题、逾期、超期阶段、阻塞）。
 * 只在 `npm run dev` 的浏览器预览里、地址带 `?stress` 时加载；不保存，不碰已有数据。
 * 用来检查「项目多了 / 任务多了 / 名字长了」时各页面的表现。
 */
import { shiftIso, todayIso } from '../utils/date';
import type { SandglassSnapshot, Task } from '../domain/types';
import { createSeedSnapshot } from './seed';

const NAMES = [
  '博士论文第三章：基于图神经网络的多尺度时空预测方法与大规模实验验证',
  '实验室网站',
  '课程助教 · 机器学习导论',
  '开源插件 sandglass-cli',
  '读书会',
  '求职准备与面试题整理',
  '健身计划',
  '家庭旅行',
  'NSFC 青年基金申请书',
  '审稿 ICLR 2027',
  '组会周报',
  '毕业答辩 PPT',
];
const PHASES = ['调研', '实现', '实验', '写作', '修改', '收尾'];

export function createStressSnapshot(now = new Date()): SandglassSnapshot {
  const snap = createSeedSnapshot(now);
  const today = todayIso(now);
  const ts = now.getTime();
  const day = 86_400_000;
  const base = snap.projects[0];
  const baseTask = snap.tasks[0];

  NAMES.forEach((title, i) => {
    const id = `stress-p${i}`;
    const milestones = Array.from({ length: 3 + (i % 4) }, (_, j) => ({
      id: `${id}-m${j}`,
      title: `阶段${j + 1}：${PHASES[j]}${i === 0 ? '——一个很长的阶段名称，用来看截断与换行' : ''}`,
      startDate: shiftIso(today, j * 10 - 20 + i),
      date: shiftIso(today, j * 10 - 11 + i),
      done: j === 0,
      goal: '', summary: '',
    }));
    snap.projects.push({
      ...base,
      id,
      title,
      color: ['#5b7a2e', '#8a4f8a', '#3d6b8c', '#b5651d', '#2e7d6b', '#a03c3c', '#6b5b95', '#c08a1e'][i % 8],
      status: i === 6 ? 'blocked' : i === 7 ? 'planned' : 'active',
      blockedReason: i === 6 ? '等导师回复修改意见，已经发了两次邮件还没回' : '',
      blockedFollowUpDate: null,
      pinned: false,
      milestones,
      deliverables: milestones.map((m, j) => ({
        ...base.deliverables[0],
        materialRefs: [],
        id: `${id}-d${j}`,
        milestoneId: m.id,
        title: `交付物 ${j + 1} · ${title.slice(0, 6)}`,
        targetDate: m.date,
      })),
      localPaths: [],
      links: [],
      startDate: shiftIso(today, -25),
      deadline: shiftIso(today, 40 + i),
    });
    for (let t = 0; t < 22; t++) {
      const done = t % 3 === 0;
      const task: Task = {
        ...baseTask,
        id: `${id}-t${t}`,
        title: `${title.slice(0, 8)} 任务 ${t}${t % 5 === 0 ? ' 这是一个标题特别长的任务，用来看卡片、列表和今天要做会不会被撑坏' : ''}`,
        projectId: id,
        milestoneId: milestones[t % milestones.length].id,
        deliverableId: null,
        done,
        // 有的一个多月前就完成了，用来看「已完成」列的折叠
        completedAt: done ? ts - (t % 2 === 0 ? t * 3 : t % 6) * day : null,
        boardStatus: done ? 'done' : (['todo', 'doing', 'review'] as const)[t % 3],
        dueDate: t % 4 === 0 ? shiftIso(today, t - 10) : null,
        scheduledDate: t % 7 === 0 ? today : null,
        scheduledStart: null,
        scheduledEnd: null,
        isFocus: false,
        waitingFor: null,
        followUpDate: null,
        deferCount: t % 8 === 0 ? 3 : 0,
        subtasks: [],
      };
      snap.tasks.push(task);
    }
  });
  for (let n = 0; n < 40; n++) {
    snap.notes.push({
      ...snap.notes[0],
      id: `stress-n${n}`,
      title: `笔记 ${n}${n % 6 === 0 ? ' 一个很长很长的笔记标题，用来看列表的截断' : ''}`,
      projectId: `stress-p${n % NAMES.length}`,
      refs: [],
      createdAt: ts - n * day,
      updatedAt: ts - n * day,
    });
  }
  snap.settings = { ...snap.settings, onboarded: true };
  return snap;
}
