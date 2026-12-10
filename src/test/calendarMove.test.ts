import { describe, expect, it } from 'vitest';
import { layoutDayBlocks, scheduledAfterDue, taskSlot, toMinutes } from '../domain/calendar';
import { scheduleAfterMove } from '../domain/reschedule';

const task = (o: Partial<Parameters<typeof scheduleAfterMove>[0]> = {}) => ({
  scheduledDate: '2026-12-09', dueDate: '2026-12-10', scheduledStart: '09:30', scheduledEnd: '11:00', estimatedMinutes: 45, ...o,
});

describe('日历拖动改排期', () => {
  it('月视图换一天：保留原来的时段', () => {
    expect(scheduleAfterMove(task(), { kind: 'day', date: '2026-12-11' })).toEqual({
      scheduledDate: '2026-12-11', scheduledStart: '09:30', scheduledEnd: '11:00',
    });
  });

  it('只有截止日的任务：拖走后设上排期日，截止日不在输出里、不会被改', () => {
    const out = scheduleAfterMove(task({ scheduledDate: null, scheduledStart: null, scheduledEnd: null }), { kind: 'day', date: '2026-12-08' });
    expect(out).toEqual({ scheduledDate: '2026-12-08', scheduledStart: null, scheduledEnd: null });
    expect(out).not.toHaveProperty('dueDate');
  });

  it('周视图网格：换日期和开始时间，时长不变', () => {
    expect(scheduleAfterMove(task(), { kind: 'slot', date: '2026-12-10', start: toMinutes('14:15') })).toEqual({
      scheduledDate: '2026-12-10', scheduledStart: '14:15', scheduledEnd: '15:45',
    });
  });

  it('从「未定时」拖进网格：长度按预估，取整到 15 分钟', () => {
    const untimed = task({ scheduledStart: null, scheduledEnd: null });
    expect(scheduleAfterMove(untimed, { kind: 'slot', date: '2026-12-09', start: 900 })).toMatchObject({ scheduledStart: '15:00', scheduledEnd: '15:45' });
    expect(scheduleAfterMove({ ...untimed, estimatedMinutes: 50 }, { kind: 'slot', date: '2026-12-09', start: 900 })).toMatchObject({ scheduledEnd: '16:00' });
  });

  it('周视图移动手填的十分钟时段，保留原来的时长', () => {
    const short = task({ scheduledStart: '09:30', scheduledEnd: '09:40' });
    expect(taskSlot(short)).toEqual({ start: 570, end: 580 });
    expect(scheduleAfterMove(short, { kind: 'slot', date: '2026-12-10', start: 660 })).toMatchObject({
      scheduledStart: '11:00', scheduledEnd: '11:10',
    });
  });

  it('结束到 24:00 就停住，不跨到第二天', () => {
    expect(scheduleAfterMove(task(), { kind: 'slot', date: '2026-12-09', start: toMinutes('23:30') })).toMatchObject({
      scheduledStart: '22:29', scheduledEnd: '23:59',
    });
  });

  it('拖到日末保留两分钟、十分钟与接近全天的时长，超长预估最多占当天', () => {
    for (const [end, start] of [['00:02', '23:57'], ['00:10', '23:49'], ['23:59', '00:00']]) {
      expect(scheduleAfterMove(task({ scheduledStart: '00:00', scheduledEnd: end }), { kind: 'slot', date: '2026-12-10', start: 1440 }))
        .toMatchObject({ scheduledStart: start, scheduledEnd: '23:59' });
    }
    expect(scheduleAfterMove(task({ scheduledStart: null, scheduledEnd: null, estimatedMinutes: 1500 }), { kind: 'slot', date: '2026-12-10', start: 1440 }))
      .toMatchObject({ scheduledStart: '00:00', scheduledEnd: '23:59' });
  });

  it('移动日末的一分钟任务仍是可编辑的有效时段，只换日期保留未填写的结束时间', () => {
    expect(scheduleAfterMove(task({ scheduledStart: '14:00', scheduledEnd: '14:01' }), { kind: 'slot', date: '2026-12-10', start: 1440 })).toMatchObject({
      scheduledStart: '23:58', scheduledEnd: '23:59',
    });
    expect(scheduleAfterMove(task({ scheduledStart: '23:59', scheduledEnd: null }), { kind: 'slot', date: '2026-12-10', start: 1439 })).toMatchObject({
      scheduledDate: '2026-12-10', scheduledStart: '23:59', scheduledEnd: null,
    });
  });

  it('拖回「未定时」：保留日期，去掉时段', () => {
    expect(scheduleAfterMove(task(), { kind: 'untimed', date: '2026-12-12' })).toEqual({ scheduledDate: '2026-12-12', scheduledStart: null, scheduledEnd: null });
  });

  it('拉下边缘：只改结束时间，至少 15 分钟', () => {
    expect(scheduleAfterMove(task(), { kind: 'end', end: toMinutes('12:15') })).toMatchObject({ scheduledStart: '09:30', scheduledEnd: '12:15' });
    expect(scheduleAfterMove(task(), { kind: 'end', end: toMinutes('09:00') })).toMatchObject({ scheduledEnd: '09:45' });
  });

  it('只有开始时间的任务，长度按预估；排到截止日之后才算晚', () => {
    expect(taskSlot(task({ scheduledEnd: null }))).toEqual({ start: 570, end: 615 });
    expect(scheduledAfterDue({ done: false, dueDate: '2026-12-10' }, '2026-12-11')).toBe(true);
    expect(scheduledAfterDue({ done: false, dueDate: '2026-12-10' }, '2026-12-10')).toBe(false);
    expect(scheduledAfterDue({ done: true, dueDate: '2026-12-10' }, '2026-12-11')).toBe(false);
  });
});

describe('同一天的时间块并排', () => {
  it('不重叠的各占整列，首尾相接不算重叠', () => {
    const out = layoutDayBlocks([{ id: 'a', start: 540, end: 600 }, { id: 'b', start: 600, end: 660 }]);
    expect(out.get('a')).toEqual({ col: 0, cols: 1 });
    expect(out.get('b')).toEqual({ col: 0, cols: 1 });
  });

  it('重叠的一组并排，空出来的列给后面的块用', () => {
    const out = layoutDayBlocks([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 570, end: 660 },
      { id: 'c', start: 600, end: 660 },
      { id: 'd', start: 720, end: 780 },
    ]);
    expect(out.get('a')).toEqual({ col: 0, cols: 2 });
    expect(out.get('b')).toEqual({ col: 1, cols: 2 });
    expect(out.get('c')).toEqual({ col: 0, cols: 2 });
    expect(out.get('d')).toEqual({ col: 0, cols: 1 });
  });
});
