import { ProactiveSettings } from './ProactiveSettings';
import { MemorySettings } from './MemorySettings';
import { useState } from 'react';
import { Row, Toggle } from '../SettingsControls';
import { Segmented } from '../Segmented';
import { names, useAssistant, clearAssistantHistory, type Preferences } from '../../assistant/state';
import { useSandglassStore } from '../../store/useSandglassStore';
import { serviceName } from '../../assistant/modelServices';
import { ModelSettings } from './ModelSettings';
import { Companion } from './Companion';

export function AssistantSettings() {
  const { prefs, update, open } = useAssistant();
  const warn = useSandglassStore(s => s.showToast);
  const [editing, edit] = useState(!prefs.config.model);
  const change = (p: Partial<Preferences>) => { if (!update(p)) warn('本机设置未写入，仅本次有效'); };
  async function clear() {
    const ok = await useSandglassStore.getState().requestConfirm({
      title: '清空本机助理对话？', message: '所有话题、草稿与归档都将删除，保留项目、笔记、工作约定和模型配置。', danger: true, confirmLabel: '清空',
    });
    if (ok) try { await clearAssistantHistory(); warn('已清空本机助理对话'); } catch { warn('对话未完全清除，请稍后重试'); }
  }
  return <>
    <Row label="提问方式" hint="选可选模型后，每次提问前都能临时换。发送前可以在输入框查看和调整所附资料">
      <Segmented label="提问方式" value={prefs.mode} onChange={mode => change({ mode })}
        options={[{ key: 'local', label: '仅本机' }, { key: 'model', label: '可选模型' }, { key: 'off', label: '停用' }]} />
    </Row>
    {prefs.mode === 'model' && <>
      <Row label={prefs.config.model ? serviceName(prefs.config) + ' · ' + prefs.config.model : '还没有选模型'} hint={editing ? undefined : prefs.config.endpoint}>
        {prefs.config.model && <button className="sg-link" aria-expanded={editing} onClick={() => edit(!editing)}>{editing ? '收起' : '修改'}</button>}
      </Row>
      {editing && <ModelSettings config={prefs.config} save={config => update({ config })} />}
    </>}
    {prefs.mode !== 'off' && <>
      <Row label="工作台入口" hint="⌘ / Ctrl + J 随时唤起。右键形象可在顶部和悬浮之间切换，专注时自动回到顶部">
        <Segmented label="工作台入口" value={prefs.entry} onChange={entry => change({ entry })}
          options={[{ key: 'header', label: '顶部' }, { key: 'float', label: '悬浮' }, { key: 'hidden', label: '隐藏' }]} />
      </Row>
      <Row label="助理形象">
        <div className="flex gap-1">{(Object.keys(names) as Preferences['animal'][]).map(animal =>
          <button key={animal} className="flex items-center gap-1 rounded-[var(--radius-md)] border border-transparent px-2 py-1 text-xs aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)]"
            aria-pressed={prefs.animal === animal} onClick={() => change({ animal })}>
            <Companion animal={animal} state="idle" paused size={22} />{names[animal]}
          </button>)}</div>
      </Row>
      <Row label="暂停形象动效"><Toggle label="暂停形象动效" checked={prefs.paused} onChange={paused => change({ paused })} /></Row>
    </>}
    <MemorySettings off={prefs.mode === 'off'}/>
    {prefs.mode !== 'off' && <ProactiveSettings />}
    <Row label="本机对话记录" hint="快问不进记录，点「接着聊」后按话题保存。只存在这台电脑，不进工作台备份">
      <div className="flex gap-3">
        {prefs.mode !== 'off' && <button className="sg-link" onClick={() => open({ history: true })}>查看对话</button>}
        <button className="sg-link" onClick={() => void clear()}>清空对话</button>
      </div>
    </Row>
  </>;
}
