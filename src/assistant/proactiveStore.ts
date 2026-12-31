import { create } from 'zustand';
import {
  defaultProactivePrefs, proactiveItems, proactiveSuggestions, proactiveTitles,
  type ProactiveKind, type ProactivePrefs, type ProactiveSuggestion,
} from '../domain/assistant/proactive';
import { timerIsActive } from '../platform/timerService';
import { useSandglassStore } from '../store/useSandglassStore';
import { todayIso } from '../utils/date';
import { useAssistant } from './state';

const key = 'sandglass.assistant.proactive.v1';
const kinds = Object.keys(proactiveTitles) as ProactiveKind[];
type ByKind<T> = Partial<Record<ProactiveKind, T>>;
type Day = {
  date: string;
  seen: ByKind<string[]>;
  covered: ByKind<string>;
  dismissed: ByKind<boolean>;
  snoozedUntil: ByKind<number>;
  focusIds: string[];
};
const emptyDay = (date: string): Day => ({ date, seen: {}, covered: {}, dismissed: {}, snoozedUntil: {}, focusIds: [] });
const ids = (values: unknown) => Array.isArray(values)
  ? values.filter((id): id is string => typeof id === 'string' && /^[0-9a-z]{1,7}$/.test(id)) : [];

export function readProactive(now = new Date()) {
  const day = emptyDay(todayIso(now));
  const prefs = { ...defaultProactivePrefs };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved?.version !== 1 || typeof saved.prefs?.enabled !== 'boolean' ||
      kinds.some(k => typeof saved.prefs[k] !== 'boolean')) return { prefs, day };
    prefs.enabled = saved.prefs.enabled;
    for (const kind of kinds) prefs[kind] = saved.prefs[kind];
    const d = saved.day;
    if (d?.date === day.date) {
      for (const kind of kinds) {
        const seen = ids(d.seen?.[kind]);
        if (seen.length) day.seen[kind] = seen;
        const [covered] = ids([d.covered?.[kind]]);
        if (covered) day.covered[kind] = covered;
        if (d.dismissed?.[kind] === true) day.dismissed[kind] = true;
        const until = d.snoozedUntil?.[kind];
        if (Number.isSafeInteger(until) && until > 0 && todayIso(new Date(until)) === day.date) day.snoozedUntil[kind] = until;
      }
      if (day.snoozedUntil.afterFocus) day.focusIds = ids(d.focusIds);
    }
  } catch { /* 损坏或禁用本机存储时保持默认关闭。 */ }
  return { prefs, day };
}

type State = {
  prefs: ProactivePrefs;
  day: Day;
  active?: ProactiveSuggestion;
  baseline?: Set<string>;
  updatePrefs: (patch: Partial<ProactivePrefs>) => boolean;
  evaluate: (blocked?: boolean, now?: Date) => void;
  recordFocusStart: (now: Date) => void;
  recordFocusEnd: (now: Date) => void;
  snoozeActive: (minutes?: number) => void;
  dismissActive: () => void;
  acceptActive: () => void;
  resetTransient: () => void;
};

export const useProactiveStore = create<State>((set, get) => {
  function save() {
    const { prefs, day } = get();
    try {
      // 只为明确要求「稍后」的汇总保留增量指纹，重启不会重放普通汇总。
      localStorage.setItem(key, JSON.stringify({ version: 1, prefs, day: { ...day, focusIds: day.snoozedUntil.afterFocus ? day.focusIds : [] } }));
      return true;
    } catch { return false; }
  }

  function close(action: 'accept' | 'dismiss' | 'snooze', minutes = 30) {
    const { active, day } = get();
    if (!active) return;
    const { kind } = active;
    if (action === 'snooze') {
      set({ active: undefined, day: { ...day, snoozedUntil: { ...day.snoozedUntil, [kind]: Date.now() + minutes * 60_000 } } });
    } else {
      const dismissed = action === 'dismiss' ? { ...day.dismissed, [kind]: true } : day.dismissed;
      set({ active: undefined, day: { ...day, dismissed, focusIds: kind === 'afterFocus' ? [] : day.focusIds } });
    }
    save();
  }

  return {
    ...readProactive(),
    updatePrefs(patch) {
      const prefs = { ...get().prefs, ...patch };
      const { active, day } = get();
      set({ prefs, active: prefs.enabled && active && prefs[active.kind] ? active : undefined });
      if (!prefs.enabled || !prefs.afterFocus) set({ baseline: undefined, day: { ...day, focusIds: [] } });
      return save();
    },
    resetTransient() {
      const { day } = get();
      set({ active: undefined, baseline: undefined, day: day.snoozedUntil.afterFocus ? day : { ...day, focusIds: [] } });
    },
    recordFocusStart(now) {
      const baseline = new Set(proactiveItems(useSandglassStore.getState(), now).map(item => item.id));
      const { day } = get();
      set({ baseline, active: undefined, day: day.snoozedUntil.afterFocus ? day : { ...day, focusIds: [] } });
    },
    recordFocusEnd(now) {
      const { baseline, day } = get();
      if (!baseline) return;
      const added = proactiveItems(useSandglassStore.getState(), now).filter(item => !baseline.has(item.id));
      const focusIds = [...new Set([...day.focusIds, ...added.map(item => item.id)])];
      set({ baseline: undefined, day: { ...day, focusIds } });
    },
    evaluate(blocked = false, now = new Date()) {
      const data = useSandglassStore.getState();
      const assistant = useAssistant.getState();
      const { prefs, baseline, day: previous } = get();
      if (!prefs.enabled || !data.settings.onboarded || assistant.prefs.mode === 'off') return get().resetTransient();
      const date = todayIso(now);
      if (previous.date !== date) {
        set({ day: emptyDay(date), active: undefined });
        save();
      }
      if (timerIsActive(data.timer, +now)) {
        if (prefs.afterFocus && !baseline) get().recordFocusStart(now);
        else if (get().active) set({ active: undefined });
        return;
      }
      if (baseline) get().recordFocusEnd(now);
      if (blocked || data.hyperfocusOpen || assistant.visible) return;

      const { day, active } = get();
      const options = proactiveSuggestions(data, now, prefs, day.focusIds);
      const focusSnoozed = (day.snoozedUntil.afterFocus ?? 0) > +now && options.some(s => s.kind === 'afterFocus');
      const eligible = options.filter(({ kind, fingerprint }) => {
        if (day.dismissed[kind]) return false;
        const until = day.snoozedUntil[kind];
        if (until) return +now >= until;
        // 汇总稍后期间即使处理掉一部分，剩余事项也不能借同批开工建议提前冒出来。
        if (day.covered[kind] && (day.covered[kind] === fingerprint || focusSnoozed) && active?.kind !== kind) return false;
        const seen = day.seen[kind];
        return active?.kind === kind || !seen || ((kind === 'followUp' || kind === 'afterFocus') && !seen.includes(fingerprint));
      });
      // 同一批命中只占一条，不排队。专注汇总优先，其次是用户约好的稍后。
      const next = eligible.find(s => s.kind === 'afterFocus') ?? eligible.find(s => day.snoozedUntil[s.kind])
        ?? eligible.find(s => s.kind === active?.kind) ?? eligible[0];
      const seen = { ...day.seen };
      const covered = { ...day.covered };
      const snoozedUntil = { ...day.snoozedUntil };
      let changed = false;
      if (next && !seen[next.kind]?.includes(next.fingerprint)) {
        const { kind, fingerprint } = next;
        seen[kind] = kind === 'followUp' ? [...(seen[kind] ?? []), fingerprint] : [fingerprint];
        changed = true;
      }
      // 本轮没展示的其他场景只去重这批事项。不能因此用掉未来的开工或收工机会。
      if (next && next.kind !== active?.kind) {
        for (const { kind, fingerprint } of eligible) {
          if (kind !== next.kind && !snoozedUntil[kind]) {
            covered[kind] = fingerprint;
            changed = true;
          }
        }
      }
      for (const kind of kinds) {
        if (snoozedUntil[kind] && (kind === next?.kind || !options.some(s => s.kind === kind))) {
          delete snoozedUntil[kind];
          changed = true;
        }
      }
      const focusIds = next?.kind === 'afterFocus' || snoozedUntil.afterFocus ? day.focusIds : [];
      if (changed || day.focusIds.length !== focusIds.length) {
        set({ active: next, day: { ...day, seen, covered, snoozedUntil, focusIds } });
        save();
      } else if (next?.fingerprint !== active?.fingerprint || next?.kind !== active?.kind) set({ active: next });
    },
    snoozeActive: minutes => close('snooze', minutes),
    dismissActive: () => close('dismiss'),
    acceptActive: () => close('accept'),
  };
});
