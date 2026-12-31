import { useLayoutEffect, useRef, useState } from 'react';
import { useProactiveStore } from '../../assistant/proactiveStore';
import { nextProactiveCheck } from '../../domain/assistant/proactive';
import { useSandglassStore } from '../../store/useSandglassStore';

const blocked = () => document.hidden || !!document.querySelector('[aria-modal="true"], dialog[open]');

export function ProactiveBanner({ enabled, quiet, full, visible }: {
  enabled: boolean; quiet: boolean; full: boolean; visible: boolean;
}) {
  const { prefs, day: { snoozedUntil }, active, evaluate, resetTransient, snoozeActive, dismissActive, acceptActive } = useProactiveStore();
  const [hidden, setHidden] = useState(true);
  const mounted = useRef(false);
  const listening = enabled && prefs.enabled;

  useLayoutEffect(() => {
    if (!listening || !mounted.current) resetTransient();
    mounted.current = true;
    if (!listening) return;
    let muted = blocked();
    function check() {
      muted = blocked();
      setHidden(muted);
      evaluate(muted);
    }
    check();
    const unsubscribe = useSandglassStore.subscribe((s, prev) => {
      if (s.timer !== prev.timer || s.projects !== prev.projects || s.tasks !== prev.tasks ||
        s.notes !== prev.notes || s.focusSessions !== prev.focusSessions || s.dailyReviews !== prev.dailyReviews ||
        s.dueItems !== prev.dueItems || s.pendingDeliveries !== prev.pendingDeliveries ||
        s.settings.deliverableLookaheadDays !== prev.settings.deliverableLookaheadDays) check();
    });
    // 对话框既有全局的，也有页面内部的。只在遮挡状态切换时重算。
    const observer = new MutationObserver(() => { if (blocked() !== muted) check(); });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal', 'open'] });
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      unsubscribe();
      observer.disconnect();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [listening, prefs, full, visible, evaluate, resetTransient]);

  useLayoutEffect(() => {
    if (!listening) return;
    let timer: number;
    function schedule() {
      const now = new Date();
      const next = nextProactiveCheck(now, Object.values(snoozedUntil));
      timer = window.setTimeout(() => {
        schedule();
        evaluate(blocked());
      }, next - +now);
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [listening, snoozedUntil, evaluate]);

  if (!listening || hidden || quiet || full || visible || !active) return null;
  const { action } = active;
  function accept() {
    acceptActive();
    const data = useSandglassStore.getState();
    if (action.type === 'review') {
      data.setReviewTab('day');
      data.openReview('day', action.date);
      data.jumpTo('telemetry');
    } else if (action.type === 'due') data.jumpTo('due');
    else {
      data.setHomeMode('detail');
      data.jumpTo('today');
    }
  }
  return <aside aria-label="场景轻提醒" className="sg-l1 fixed bottom-5 left-1/2 z-40 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-[13px]">
    <div role="status" className="min-w-0">
      <strong className="font-semibold">{active.title}</strong>
      <div className="mt-0.5 text-[var(--ink-secondary)]">{active.summary}</div>
    </div>
    <div className="flex items-center gap-3">
      <button type="button" className="px-btn-primary rounded-[var(--radius-btn)] bg-[var(--accent)] px-3 py-1.5" onClick={accept}>{active.actionLabel}</button>
      <button type="button" className="sg-link" title="30 分钟后提醒" onClick={() => snoozeActive()}>稍后</button>
      <button type="button" className="sg-link" title="今天不再提醒此类事项" onClick={dismissActive}>忽略</button>
    </div>
  </aside>;
}
