import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeaderSlotsContext } from '../components/pageHeaderSlotsContext';
import { createSeedSnapshot } from '../data/seed';
import type { TodayStats } from '../domain/telemetry';
import { useSandglassStore } from '../store/useSandglassStore';
import { DueView } from '../views/DueView';
import { AttentionColumn } from '../views/today/AttentionColumn';

const st = useSandglassStore.getState;
// 演示数据：宽带过了 2 天、视频会员 3 天后自动续费、信用卡 4 天后（金额不固定）、ChatGPT 美元……
const seed = createSeedSnapshot(new Date(2026, 11, 8, 10));
const status = document.createElement('div');
const action = document.createElement('div');
const get = (id: string) => st().dueItems.find((i) => i.id === id)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10));
  document.body.append(status, action);
  useSandglassStore.setState({ ...seed, phase: 'ready', persist: async () => {}, dueItems: seed.dueItems });
});
afterEach(() => {
  cleanup();
  status.remove();
  action.remove();
  vi.useRealTimers();
});

const renderPage = () =>
  render(<PageHeaderSlotsContext.Provider value={{ title: null, status, action }}><DueView /></PageHeaderSlotsContext.Provider>);

describe('到期事项页', () => {
  it('三组按还剩几天分；卡片折成人民币；本月还要付不算金额不固定的', () => {
    renderPage();
    expect(status).toHaveTextContent('8 项');
    expect(within(screen.getByRole('region', { name: '7 天内' })).getAllByRole('button', { name: /^(宽带|视频会员|信用卡还款|ChatGPT Plus)$/ })).toHaveLength(4);
    expect(screen.getByRole('region', { name: '本月' })).toHaveTextContent('助学贷款');
    expect(screen.getByRole('region', { name: '每月固定' })).toHaveTextContent('约¥1,434一年约 ¥17,208');
    expect(screen.getByRole('region', { name: '本月还要付' })).toHaveTextContent('约¥1,169还有 6 笔；1 笔金额不固定，没算进去');
  });

  it('「已缴」直接滚到下一期并记一笔；金额不固定的「已还」先问这期多少', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '已缴' }));
    expect(get('due-broadband')).toMatchObject({ dueDate: '2027-01-06', payments: [{ date: '2026-12-08', amount: 119 }] });
    expect(st().toast).toBe('「宽带」下次 01-06 到期，记了 ¥119');

    fireEvent.click(within(screen.getByRole('region', { name: '7 天内' })).getByRole('button', { name: '已还' }));
    const ask = screen.getByRole('dialog', { name: '「信用卡还款」这期多少' });
    fireEvent.change(within(ask).getByLabelText('金额'), { target: { value: '3286.40' } });
    fireEvent.click(within(ask).getByRole('button', { name: '记下' }));
    expect(get('due-card')).toMatchObject({ dueDate: '2027-01-12', payments: [{ date: '2026-12-08', amount: 3286.4 }] });
  });

  it('新建：选证件默认提前 30 天；保存后出现在列表里', () => {
    renderPage();
    fireEvent.click(within(action).getByRole('button', { name: '新建到期事项' }));
    const dialog = screen.getByRole('dialog', { name: '新建到期事项' });
    fireEvent.change(within(dialog).getByLabelText('名称'), { target: { value: '驾照' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '证件' }));
    expect(within(dialog).getByLabelText('提前几天提醒')).toHaveValue('30');
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(st().dueItems.at(-1)).toMatchObject({ title: '驾照', category: 'document', remindDays: 30, amount: null, payments: [] });
  });
});

describe('首页「需要注意」', () => {
  it('进了提醒窗口的到期事项各占一行，自动续费的给管理页；计数算上它们', () => {
    render(<AttentionColumn health={[]} tasks={[]} todayStats={{ todayDate: '2026-12-08' } as TodayStats} lookaheadDays={7} variants={{}} />);
    expect(screen.getByRole('heading', { name: /需要注意/ })).toHaveTextContent('需要注意3');
    expect(screen.getByText('过了 2 天还没缴')).toBeInTheDocument();
    expect(screen.getByText('3 天后自动续费')).toBeInTheDocument();
    expect(screen.getByText('4 天后到期')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '去管理页' })).toBeInTheDocument();
    expect(screen.queryByText('ChatGPT Plus')).toBeNull();
  });
});
