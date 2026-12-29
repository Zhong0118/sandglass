import { expect, it } from 'vitest';
import { agentFixture } from './agentFixture';
import { queryNotes } from '../domain/assistant/notes';
import { resolveScope } from '../domain/assistant/scope';
import { focusFacts } from '../domain/focusFacts';
import { prepareTurn } from '../assistant/answer';
import { reportFor } from '../assistant/insights';
import { focusStats, getNote, searchNotes } from '../domain/agentApi';
import { shiftIso, todayIso } from '../utils/date';

const { data, projectId, yesterday } = agentFixture();
const scope = { projects: [projectId], notes: [] };
const today = todayIso();

it('跨午夜的半秒按累计值取整，逐日相加仍等于整轮记录', () => {
  const midnight = +new Date(today + 'T00:00:00');
  const focusSessions = [{ ...data.focusSessions[0], startedAt: midnight - 30_500, endedAt: midnight + 29_500, durationMinutes: 1 }];
  const snapshot = { ...data, focusSessions };
  const seconds = (day: string) => reportFor(snapshot, scope, prepareTurn(snapshot, scope, day + '专注多久').report!, 0).summary!.专注秒数;
  expect(seconds(yesterday) + seconds(today)).toBe(60);
  expect(focusStats(snapshot, { days: 2 }).daily).toEqual([{ date: yesterday, minutes: 0 }, { date: today, minutes: 1 }]);
});

it('本机返回命中原文行号，检索前剔除图片和路径，MCP 全文接口保持原契约', () => {
  const content = '首段\r\n![隐私](note-images/图片.png)\n/Users/private/内部\n第二条需补单位';
  const snapshot = { ...data, notes: [{ ...data.notes[0], content }] };
  const local = prepareTurn(snapshot, { ...scope, linkedNotes: true }, '查找笔记「单位」');
  expect(local.sources).toMatchObject([{ kind: 'note', id: 'note', line: 4 }]);
  expect(local.text).not.toMatch(/private|隐私|图片.png/);
  expect(searchNotes(snapshot, { projectId, query: '单位' })[0].snippet).toContain('第二条需补单位');
  expect(getNote(snapshot, 'note').content).toBe(content);
});

it('同名项目按 ID 分开，手动补记、无项目、空范围以及两种时间口径独立可查', () => {
  const base = data.focusSessions[0];
  const sessions = [base, { ...base, id: 'other', projectId: data.projects[1].id, taskId: null },
    { ...base, id: 'manual', source: 'manual' as const, durationMinutes: 10, projectId: null, taskId: null }];
  const snapshot = { ...data, focusSessions: sessions };
  const selected = resolveScope(snapshot, scope);
  expect(focusFacts(selected.focusSessions, [yesterday], 'elapsed')).toMatchObject({
    basis: 'elapsed', totalSeconds: 900, sessionIds: [base.id], byProject: [{ projectId, seconds: 900 }],
  });
  expect(focusFacts(selected.focusSessions, [yesterday], 'ended').totalSeconds).toBe(1800);
  expect(focusFacts(sessions, [shiftIso(yesterday, -1), yesterday], 'elapsed')).toMatchObject({
    totalSeconds: 4200, manualSeconds: 600, byProject: [
      { projectId, seconds: 1800 }, { projectId: data.projects[1].id, seconds: 1800 }, { projectId: null, seconds: 600 },
    ],
  });
  expect(focusFacts(resolveScope(snapshot, scope, []).focusSessions, [yesterday], 'ended').sessionIds).toEqual([]);
});

it('笔记区分未加载、未授权和无命中，撤权或删除关联立即生效', () => {
  const allowed = { ...scope, linkedNotes: true };
  expect(queryNotes(undefined, allowed, {})).toEqual({ status: 'unavailable' });
  expect(queryNotes(data, scope, {})).toEqual({ status: 'unauthorized' });
  expect(queryNotes(data, allowed, { query: '无此关键词' })).toMatchObject({ status: 'ok', items: [] });
  expect(queryNotes(data, allowed, { projectIds: [data.projects[1].id] })).toEqual({ status: 'unauthorized' });
  const unlinked = { ...data, notes: [{ ...data.notes[0], refs: [] }] };
  expect(queryNotes(unlinked, allowed, {})).toMatchObject({ status: 'ok', items: [] });
  const explicit = queryNotes(data, { projects: [], notes: ['note'] }, { noteId: 'note' });
  expect(explicit).toMatchObject({ items: [{ id: 'note', projectId: undefined, refs: [] }] });
});

it('笔记先核对对象、项目和关联，再排序和分页，敏感文本不参与命中', () => {
  const n = { ...data.notes[0], content: '<img src="private">\n![x](data:image/png;base64,private)\n' +
    '评审记录 https://private.com\n第二条补单位 ' + '长'.repeat(300) + '尾部机密' };
  const snapshot = { ...data, notes: [
    { ...n, id: 'outside', projectId: data.projects[1].id, updatedAt: n.updatedAt + 2 },
    { ...n, id: 'newer', updatedAt: n.updatedAt + 1 }, n,
  ] };
  const allowed = { ...scope, linkedNotes: true };
  const ref = { kind: 'deliverable' as const, id: 'form' };
  const hit = queryNotes(snapshot, allowed, { query: '单位', ref }, { limit: 1 });
  expect(hit).toMatchObject({ status: 'ok', items: [{ id: 'newer', line: 4, refs: [{ ...ref, label: '待审表格' }] }],
    meta: { total: 2, nextOffset: 1 } });
  expect(JSON.stringify(hit)).not.toMatch(/尾部机密|private|outside|base64|content/);
  expect(queryNotes(snapshot, allowed, { query: 'private' })).toMatchObject({ items: [] });
  expect(queryNotes(snapshot, allowed, { ref: { ...ref, id: 'pdf' } })).toMatchObject({ items: [] });
});
