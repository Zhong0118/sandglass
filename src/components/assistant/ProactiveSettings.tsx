import { useProactiveStore } from '../../assistant/proactiveStore';
import { proactiveTitles, type ProactiveKind, type ProactivePrefs } from '../../domain/assistant/proactive';
import { useSandglassStore } from '../../store/useSandglassStore';
import { Row, Toggle } from '../SettingsControls';
import './proactive.css';

const when: Record<ProactiveKind, string> = {
  startDay: '工作日 06:00–18:00 首次打开时', followUp: '到了约好的跟进日，或暂缓项目的回看日',
  afterFocus: '专注期间新增的事项，结束后合成一条', endDay: '17:30 后，当天复盘还没写时',
};

export function ProactiveSettings() {
  const { prefs, updatePrefs } = useProactiveStore();
  function change(patch: Partial<ProactivePrefs>) {
    if (!updatePrefs(patch)) useSandglassStore.getState().showToast('本机设置未写入，仅本次有效');
  }
  return <section aria-label="场景轻提醒" className="border-b border-[var(--hairline)]">
    <div><Row label="场景轻提醒" hint="到了合适的时候提一句，专注时不打扰。只在本机判断，不调用模型">
      <Toggle label="场景轻提醒" checked={prefs.enabled} onChange={enabled => change({ enabled })} />
    </Row></div>
    {prefs.enabled && <div role="group" aria-label="提醒场景" className="sg-nudge-kinds">
      {(Object.keys(proactiveTitles) as ProactiveKind[]).map(kind => <div key={kind}>
        <b>{proactiveTitles[kind]}</b><small>{when[kind]}</small>
        <Toggle label={proactiveTitles[kind]} checked={prefs[kind]} onChange={value => change({ [kind]: value })} />
      </div>)}
    </div>}
  </section>;
}
