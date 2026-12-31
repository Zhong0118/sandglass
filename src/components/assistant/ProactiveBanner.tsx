import { useLayoutEffect, useRef, useState } from 'react';
import { CalendarClock, ListPlus, Sunrise, Sunset, type LucideIcon } from 'lucide-react';
import { useProactiveStore } from '../../assistant/proactiveStore';
import { nextProactiveCheck, type ProactiveKind, type ProactiveSuggestion } from '../../domain/assistant/proactive';
import { useMainLeft } from '../../hooks/useMainLeft';
import { useSandglassStore } from '../../store/useSandglassStore';
import './proactive.css';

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
  return <Nudge suggestion={active} accept={accept} snooze={() => snoozeActive()} dismiss={dismissActive} />;
}

const icons: Record<ProactiveKind, LucideIcon> = { startDay: Sunrise, followUp: CalendarClock, afterFocus: ListPlus, endDay: Sunset };

function Nudge({ suggestion, accept, snooze, dismiss }: {
  suggestion: ProactiveSuggestion; accept: () => void; snooze: () => void; dismiss: () => void;
}) {
  const calm = useSandglassStore(s => s.view === 'today' && s.settings.homeMode === 'calm');
  const still = useSandglassStore(s => s.settings.motion === 'reduce');
  const left = useMainLeft();
  const Icon = icons[suggestion.kind];
  // 停靠时让内容区、操作反馈和更新提示一起上移，见 --dock-room。
  useLayoutEffect(() => {
    if (calm) return;
    document.documentElement.toggleAttribute('data-nudge', true);
    return () => { document.documentElement.toggleAttribute('data-nudge', false); };
  }, [calm]);
  return <aside aria-label="场景轻提醒" className="sg-nudge" data-calm={calm || undefined} data-still={still || undefined} style={calm ? undefined : { left }}>
    <Icon size={15} aria-hidden="true" />
    <div role="status" className="sg-nudge-text"><strong>{suggestion.title}</strong><span>{suggestion.summary}</span></div>
    <div className="sg-nudge-actions">
      <button type="button" onClick={accept}>{suggestion.actionLabel}</button>
      <button type="button" title="30 分钟后提醒" onClick={snooze}>稍后</button>
      <button type="button" title="今天不再提醒此类事项" onClick={dismiss}>忽略</button>
    </div>
  </aside>;
}
