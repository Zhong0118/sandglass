import { useEffect, useId, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { useSandglassStore } from '../store/useSandglassStore';
import { useCompletionMotion } from '../theme/completionMotion';
import { isImeKey } from '../utils/ime';

export function ResumePromptBand() {
  const prompt = useSandglassStore(s => s.resumePrompt);
  const project = useSandglassStore(s => s.projects.find(p => p.id === prompt?.projectId && p.status !== 'done'));
  const edit = useSandglassStore(s => s.editResumeDraft);
  const resolve = useSandglassStore(s => s.resolveResumePrompt);
  const playing = useCompletionMotion();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (prompt && !project) resolve(false);
  }, [project, prompt, resolve]);
  useEffect(() => {
    if (prompt?.reason === 'end-day' && !playing) input.current?.focus();
  }, [playing, prompt?.projectId, prompt?.reason]);

  if (!prompt || !project || (playing && !prompt.draft)) return null;
  return (
    <form aria-label="接续说明" className="sg-l1 col-span-full flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-left text-xs"
      onSubmit={e => e.preventDefault()}>
      <label htmlFor={inputId} className="flex min-w-0 max-w-full items-center gap-1.5 text-[var(--ink-secondary)]">
        <RotateCcw size={13} className="shrink-0 text-[var(--accent-ink)]" />
        <span className="truncate font-medium" title={project.title}>{project.title}</span>
        <span className="shrink-0">下次从哪继续？</span>
      </label>
      <input id={inputId} ref={input} type="text" maxLength={500} aria-label={project.title + '，下次从哪继续？'}
        className="h-8 min-w-[10rem] flex-1 rounded-[var(--radius-sm)] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--ink-primary)] focus:border-[var(--accent)]" value={prompt.draft}
        onChange={e => edit(e.target.value)}
        onKeyDown={e => {
          if (isImeKey(e.nativeEvent)) return;
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation(); resolve(e.key === 'Enter');
          }
        }} />
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button type="button" tabIndex={0} onClick={() => resolve(true)} aria-label="保存接续说明" disabled={!prompt.draft.trim()}
          className="h-8 rounded-[var(--radius-btn)] px-2.5 font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] disabled:opacity-40">保存</button>
        <button type="button" tabIndex={0} onClick={() => resolve(false)}
          className="h-8 rounded-[var(--radius-btn)] px-2 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]">跳过</button>
      </div>
    </form>
  );
}
