import { externalUrl, LINK_HINT, type Material } from '../../domain/deliverables';
import { PROJECT_COLOR_SLOTS } from '../../domain/projectColors';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';

export const COLOR_PRESETS = PROJECT_COLOR_SLOTS;

export { DELIVERABLE_TONE } from '../../components/statusOptions';

export async function openLocalPath(path: string) {
  const res = await desktopBridge.openLocalPath(path);
  useSandglassStore.getState().showToast(res.message);
}

export async function openMaterial(material: Material) {
  if (material.kind !== 'link') return openLocalPath(material.value);
  const { showToast } = useSandglassStore.getState();
  if (!externalUrl(material.value)) { showToast(LINK_HINT); return; }
  try { await desktopBridge.openExternal(material.value); }
  catch (err) { showToast('无法打开材料：' + String(err)); }
}
