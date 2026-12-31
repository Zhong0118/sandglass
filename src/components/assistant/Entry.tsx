import { lazy, Suspense, useEffect } from 'react';
import { useAssistant, names } from '../../assistant/state';
import { useSandglassStore } from '../../store/useSandglassStore';
import { isWindows } from '../../platform/system';
import { timerIsActive } from '../../platform/timerService';
import { isImeKey } from '../../utils/ime';
import { Companion, FloatingCompanion } from './Companion';
import { ProactiveBanner } from './ProactiveBanner';
import { switchEntry } from './switchEntry';

const Conversation = lazy(() => import('./Conversation'));

function useAppearance() {
  const { animal, entry, mode, paused } = useAssistant(s => s.prefs);
  const quiet = useSandglassStore(s => timerIsActive(s.timer));
  const still = useSandglassStore(s => s.settings.motion === 'reduce');
  return { animal, entry, mode, paused: paused || still, quiet };
}
export function AssistantEntry() {
  const { animal, entry, mode, paused, quiet } = useAppearance();
  const { visible, launch, open, hide } = useAssistant();
  if (mode === 'off' || entry === 'hidden' || (entry === 'float' && !quiet)) return null;
  const label = (visible ? '收起' : launch ? '继续与' : '问问') + names[animal] + (launch && !visible ? '对话' : '');
  return <button aria-label={label} title={label + (isWindows ? ' · Ctrl+J' : ' · ⌘J') + '\n右键' + (entry === 'float' ? '固定在顶栏' : '改为悬浮')} aria-expanded={visible}
    className="px-btn grid h-8 w-8 place-items-center rounded-[var(--radius-md)] hover:bg-[var(--bg-hover)]"
    onContextMenu={e => { e.preventDefault(); switchEntry(); }}
    onClick={() => visible ? hide(true) : open()}>
    <Companion animal={animal} paused={paused || visible} state={quiet ? 'quiet' : 'idle'} size={27} />
  </button>;
}

export function AssistantHost() {
  const { animal, entry, mode, paused, quiet } = useAppearance();
  const { launch, visible, open, hide, epoch, hint } = useAssistant();
  const full = useSandglassStore(s => s.hyperfocusOpen);
  const ready = useSandglassStore(s => s.settings.onboarded);
  const enabled = mode !== 'off' && ready && !full;
  useEffect(() => {
    if (full) hide(true);
    if (!enabled) return;
    function key(e: KeyboardEvent) {
      if (isImeKey(e) || e.defaultPrevented || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) ||
        e.code !== 'KeyJ' || e.repeat || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (visible) hide(true); else open();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [enabled, full, hide, open, visible]);

  return <>
    <ProactiveBanner enabled={mode !== 'off' && ready} quiet={quiet} full={full} visible={visible} />
    {enabled && !visible && entry === 'float' && !quiet && <FloatingCompanion animal={animal} state="idle"
      hint={hint} paused={paused} onOpen={() => open()} onDock={switchEntry} />}
    {launch && <Suspense fallback={null}>
      <Conversation key={epoch} launch={launch} visible={visible && enabled} quiet={quiet} paused={paused} />
    </Suspense>}
  </>;
}
