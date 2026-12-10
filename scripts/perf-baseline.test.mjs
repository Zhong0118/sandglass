import { expect, it, vi } from 'vitest';

it('十次切换项目按与输入延迟相同的分位数口径汇总，少勾一个任务会报失败', async () => {
  // 给基线脚本回放十个已知延迟，测试其统计输出，不受机器快慢影响。
  const switches = Array.from({ length: 10 }, (_, i) => '项目 ' + (i + 2) + ' · 论文');
  const noop = () => {};
  const page = {
    async goto(url) {
      if (url === 'about:blank') return;
      document.body.replaceChildren();
      for (const name of switches) {
        const el = document.createElement('span');
        el.textContent = name;
        document.body.append(el);
      }
      const button = document.createElement('button');
      button.setAttribute('aria-label', '完成任务：测试');
      document.body.append(button);
    },
    evaluate: (fn, arg) => fn(arg),
    cdp: () => ({ metrics: ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'].map(name => ({ name, value: 0 })) }),
    click(selector) {
      const i = switches.findIndex(name => selector === 'text="' + name + '"');
      if (i >= 0) window.__ev.push({ id: i + 1, d: (i + 1) * 16 });
    },
    keyboard: { type: noop, press: noop }, mouse: { click: noop },
    waitForTimeout: noop, waitForSelector: noop, waitForFunction: noop,
  };
  vi.stubGlobal('PerformanceObserver', class { observe() {} });
  vi.stubGlobal('taskSpace', () => ({ page: () => page }));
  const log = vi.spyOn(console, 'log').mockImplementation(noop);
  try {
    await import('./perf-baseline.mjs');
    const report = JSON.parse(log.mock.lastCall[0]);
    expect(report['切换项目']).toMatchObject({ inputs: 10, p50: 80, p95: 160, max: 160 });
    expect(report['连续勾选'].ok).toBe(false);
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    delete window.__ev;
  }
});
