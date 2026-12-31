import { useProactiveStore } from '../../assistant/proactiveStore';
import { proactiveTitles, type ProactiveKind, type ProactivePrefs } from '../../domain/assistant/proactive';
import { useSandglassStore } from '../../store/useSandglassStore';
import { Row, Toggle } from '../SettingsControls';

export function ProactiveSettings() {
  const { prefs, updatePrefs } = useProactiveStore();
  function change(patch: Partial<ProactivePrefs>) {
    if (!updatePrefs(patch)) useSandglassStore.getState().showToast('本机设置未写入，仅本次有效');
  }
  return <>
    <Row label="场景轻提醒" hint="纯本机判断，不联网也不调用模型。专注时保持安静，同类事项合并展示">
      <Toggle label="场景轻提醒" checked={prefs.enabled} onChange={enabled => change({ enabled })} />
    </Row>
    {prefs.enabled && (Object.keys(proactiveTitles) as ProactiveKind[]).map(kind =>
      <Row key={kind} label={proactiveTitles[kind]}>
        <Toggle label={proactiveTitles[kind]} checked={prefs[kind]} onChange={value => change({ [kind]: value })} />
      </Row>)}
  </>;
}
