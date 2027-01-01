import { useRef, useState } from 'react';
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
  return <>
    <button ref={anchor} className="sg-icon-btn text-sm" aria-label="显示设置" title="显示设置" aria-expanded={open}
      onClick={() => setOpen(!open)}>Aa</button>
    <AnchoredPopover anchor={anchor} open={open} onClose={() => setOpen(false)} label="笔记显示设置" align="end" width={304} avoidEdges>
      <div className="flex max-h-[var(--popover-room)] flex-col gap-3 overflow-y-auto p-3 text-xs">
        <Segmented label="纸色范围" value={scope} onChange={setScope}
          options={[{ key: 'global', label: '全局默认' }, { key: 'local', label: '本篇纸色' }]} />
        <div className="grid grid-cols-3 gap-1">
          {notePapers.map(key => <button key={key} aria-pressed={key === (local ? paper : value.paper)}
            className="rounded-[var(--radius-md)] p-1 hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)]"
            onClick={() => local ? change(key) : save({ ...value, paper: key })}>
            <span className="sg-note-paper mb-1 block h-6 rounded-[var(--radius-sm)] border" data-paper={key} />
            {names[key]}
          </button>)}
        </div>
        {local ? <button className="sg-link" onClick={() => change()}>跟随全局{!paper && '（当前）'}</button> : <>
          {paper && <p>本篇使用独立纸色「{names[paper]}」</p>}
          <div className="flex items-center justify-between">字号
            <Segmented label="字号" value={value.size} onChange={size => save({ ...value, size })}
              options={[{ key: 'sm', label: '小' }, { key: 'md', label: '中' }, { key: 'lg', label: '大' }]} />
          </div>
          <div className="flex items-center justify-between">版心
            <Segmented label="版心" value={value.width} onChange={width => save({ ...value, width })}
              options={[{ key: 'narrow', label: '舒适居中' }, { key: 'wide', label: '宽屏' }]} />
          </div>
          <div className="flex items-center justify-between">字体
            <Segmented label="字体" value={value.font} onChange={font => save({ ...value, font })}
              options={[{ key: 'theme', label: '主题' }, { key: 'sans', label: '无衬线' }, { key: 'serif', label: '衬线' }]} />
          </div>
        </>}
      </div>
    </AnchoredPopover>
  </>;
}
