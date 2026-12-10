import { externalUrl, LINK_HINT, sameTargetMaterial, type Material } from '../../domain/deliverables';
import { PROJECT_COLOR_SLOTS } from '../../domain/projectColors';
import type { LocalResource } from '../../domain/types';
import { desktopBridge } from '../../platform/desktop';
import { useSandglassStore } from '../../store/useSandglassStore';

export const COLOR_PRESETS = PROJECT_COLOR_SLOTS;

export { DELIVERABLE_TONE } from '../../components/statusOptions';

/** 链接去掉 http(s):// 再显示，悬停看完整网址 */
export const displayUrl = (url: string) => url.replace(/^https?:\/\//, '');

/** 给绑定的本地文件换位置：所有用到它的交付卡跟着变 */
export async function relocateLocalResource(projectId: string, res: Pick<LocalResource, 'id' | 'kind'>) {
  const picked = await desktopBridge.pickLocalPath(res.kind === 'folder');
  const store = useSandglassStore.getState();
  if (!picked) return false;
  const project = store.projects.find((p) => p.id === projectId);
  if (!project) return false;
  const kind = res.kind === 'folder' ? 'folder' : 'file';
  const taken = sameTargetMaterial(project, res.id, kind, picked);
  if (taken) {
    store.showToast(`项目里已有「${taken.name}」指向这里`);
    return false;
  }
  await store.updateProject(projectId, { localPaths: project.localPaths.map((l) => (l.id === res.id ? { ...l, path: picked, kind } : l)) });
  // updateProject 内部出错时已弹提示，检查更新是否实际生效再返回结果
  const updated = useSandglassStore.getState().projects.find(p => p.id === projectId);
  return !!updated?.localPaths.some(l => l.id === res.id && l.path === picked);
}

/** 打开项目绑定的本地文件或文件夹；找不到时问要不要重新选位置 */
export async function openLocalResource(projectId: string, res: Pick<LocalResource, 'id' | 'label' | 'path' | 'kind'>) {
  const store = useSandglassStore.getState();
  const opened = await desktopBridge.openLocalPath(res.path);
  if (!opened.missing) {
    store.showToast(opened.message);
    return;
  }
  const relocate = await store.requestConfirm({
    title: `找不到「${res.label}」`,
    message: `原来的位置：${res.path}。可能被移走、改名或删除了。重新选择位置后，用到它的交付卡会一起更新。`,
    confirmLabel: '重新选择位置',
  });
  if (relocate && (await relocateLocalResource(projectId, res))) store.showToast(`已更新「${res.label}」的位置`);
}

export async function openMaterial(projectId: string, material: Material) {
  if (material.kind !== 'link') return openLocalResource(projectId, { id: material.id, label: material.name, path: material.value, kind: material.kind });
  const { showToast } = useSandglassStore.getState();
  if (!externalUrl(material.value)) { showToast(LINK_HINT); return; }
  try { await desktopBridge.openExternal(material.value); }
  catch (err) { showToast('无法打开材料：' + String(err)); }
}
