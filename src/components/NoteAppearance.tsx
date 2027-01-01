import { useRef, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { notePapers, type NotePaper } from '../domain/types';
import { AnchoredPopover } from './AnchoredPopover';
import { Segmented } from './Segmented';

export interface Appearance {
  paper: NotePaper;
  size: 'sm' | 'md' | 'lg';
  width: 'narrow' | 'wide';
  font: 'theme' | 'sans' | 'serif';
}

const names = { theme: '跟随主题', paper: '纸白', warm: '暖羊皮', sage: '豆沙绿', slate: '雾蓝灰', ink: '深夜墨纸' };

export function NoteAppearance({ value, save, paper, change }: {
  value: Appearance; save: (next: Appearance) => void; paper?: NotePaper; change: (paper?: NotePaper) => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'global' | 'local'>(paper ? 'local' : 'global');
  const local = scope === 'local';
  const chosen = local ? paper : value.paper;
  return <>
    <button ref={anchor} className="sg-icon-btn relative text-sm" aria-label="显示设置" aria-expanded={open}
      title={paper ? `显示设置 · 本篇纸色「${names[paper]}」` : '显示设置'} onClick={() => setOpen(!open)}>
      Aa
      {paper && <span aria-hidden="true" data-paper={paper} className="sg-note-paper sg-paper-dot" />}
    </button>
    <AnchoredPopover anchor={anchor} open={open} onClose={() => setOpen(false)} label="笔记显示设置" align="end" width={312} avoidEdges>
      <div className="flex max-h-[var(--popover-room)] flex-col gap-3 overflow-y-auto p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="sg-label">纸色</h3>
          <Segmented label="纸色范围" value={scope} onChange={setScope}
            options={[{ key: 'global', label: '全局默认' }, { key: 'local', label: '本篇纸色' }]} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {notePapers.map(key => <button key={key} type="button" aria-pressed={key === chosen} className="sg-paper-swatch"
            onClick={() => local ? change(key) : save({ ...value, paper: key })}>
            <span aria-hidden="true" data-paper={key} className="sg-note-paper sg-paper-sample">
              <span className="sg-paper-aa">Aa</span>
              <span className="sg-paper-lines" />
              {key === chosen && <Check size={12} className="absolute right-1 top-1" />}
            </span>
            {names[key]}
          </button>)}
        </div>
        <p className="leading-relaxed text-[var(--ink-muted)]">
          {local ? paper ? `这篇固定用「${names[paper]}」，其他笔记仍跟随全局默认` : '这篇跟随全局默认，选一种纸色后只改这篇'
            : paper ? `这篇另设了「${names[paper]}」，全局默认对它不生效` : '所有没有单独设置的笔记都用这里的纸色'}
        </p>
        {local ? paper && <button type="button" className="sg-link flex items-center gap-1 self-start" onClick={() => change()}>
          <RotateCcw size={12} aria-hidden="true" />跟随全局
        </button> : <div className="grid grid-cols-[2.5rem_1fr] items-center gap-x-2 gap-y-2.5 border-t border-[var(--hairline)] pt-3">
          <span className="text-[var(--ink-muted)]">字号</span>
          <div className="justify-self-end"><Segmented label="字号" value={value.size} onChange={size => save({ ...value, size })}
            options={[{ key: 'sm', label: '小' }, { key: 'md', label: '中' }, { key: 'lg', label: '大' }]} /></div>
          <span className="text-[var(--ink-muted)]">版心</span>
          <div className="justify-self-end"><Segmented label="版心" value={value.width} onChange={width => save({ ...value, width })}
            options={[{ key: 'narrow', label: '舒适居中' }, { key: 'wide', label: '宽屏' }]} /></div>
          <span className="text-[var(--ink-muted)]">字体</span>
          <div className="justify-self-end"><Segmented label="字体" value={value.font} onChange={font => save({ ...value, font })}
            options={[{ key: 'theme', label: '主题' }, { key: 'sans', label: '无衬线' }, { key: 'serif', label: '衬线' }]} /></div>
        </div>}
      </div>
    </AnchoredPopover>
  </>;
}
