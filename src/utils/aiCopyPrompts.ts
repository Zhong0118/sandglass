import { estimated, waiting } from '../domain/assistant/context';
import type { FocusSession, NoteItem, Project, Task } from '../domain/types';
import { buildProjectPhaseReportMarkdown, projectForAiReport } from './artifactExport';
import { daysFromToday } from './date';

// 手写内容里也可能粘贴本机路径。保留 Markdown 换行和用户选择附上的网页链接。
function stripLocalPaths(markdown: string) {
  return markdown.replace(/https?:\/\/[^\s>]+|(?:file:\/\/|[a-z]:[\\/]|\\\\|~[\\/]|(?<![\p{L}\d])\/(?=\S)|\/(?=[^\s/。；，]+\/))[^\n。；，]*/giu,
    match => /^https?:/i.test(match) ? match : '…');
}

export function buildWeeklyReportAiPrompt(markdown: string, weekNumber: number, rangeLabel: string) {
  return [
    `你是我的周报编辑。以下是我在流沙记录的第 ${weekNumber} 周（${rangeLabel}）工作事实。`,
    '只基于下方事实改写，不编造进展或数字，不把未完成事项写成成果。请分三段输出：',
    '1. 给导师或团队的简明版，先说结果，再说需要协助的事。',
    '2. 自用复盘，提炼有效做法和卡点。',
    '3. 下周重点建议，最多三项，标明建议，别替我承诺日期。',
    '', '## 周报事实', '', stripLocalPaths(markdown),
  ].join('\n');
}

export function buildPhaseReportAiPrompt(
  project: Project, tasks: Task[], focusSessions: FocusSession[], milestoneId: string | null, notes: NoteItem[], includeLinks: boolean,
) {
  const visible = notes.filter(n => !n.private);
  const markdown = buildProjectPhaseReportMarkdown(projectForAiReport(project, notes), tasks, focusSessions, milestoneId, visible, includeLinks);
  return [
    '请作为项目助理，依据下方记录整理阶段复盘，逐项对照目标、实际产出和验收状态。',
    '提炼一段可对外汇报的摘要，再列出风险、证据缺口和下一步排查建议。',
    '不编造未记录的成果或数字，不把待核验或待验收写成已完成或已交付。',
    '', '## 汇报事实', '', stripLocalPaths(markdown),
  ].join('\n');
}

export function buildOverdueTriageAiPrompt(groups: { project: Project | null; tasks: Task[] }[], today: string) {
  const lines = [
    `今天是 ${today}。请帮我梳理逾期任务，按「今天立刻推进 / 拆小 / 改期 / 建议放弃」逐项分类。`,
    '给出简洁的优先级建议和理由，今天最多选三项。等待中的事项先核对依赖，反复顺延的任务请建议一个能在 10 分钟内开始的步骤。',
  ];
  for (const { project, tasks } of groups) {
    lines.push('', '## ' + (project ? stripLocalPaths(project.title) : '无项目'));
    for (const task of tasks) {
      const phase = project?.milestones.find(m => m.id === task.milestoneId);
      lines.push('- ' + [
        stripLocalPaths(task.title), phase && `阶段：${stripLocalPaths(phase.title)}`,
        `原截止日 ${task.dueDate}`, `逾期 ${-daysFromToday(task.dueDate!, today)} 天`,
        task.deferCount > 0 && `顺延 ${task.deferCount} 次`, waiting(task) ? '等待中' : '未在等待',
        estimated(task) && `预估 ${task.estimatedMinutes} 分钟`,
        `未完成子步骤 ${task.subtasks.filter(s => !s.done).length} 个`,
      ].filter(Boolean).join(' · '));
    }
  }
  return lines.join('\n');
}
