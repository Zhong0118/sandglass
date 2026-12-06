import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { sandglassRepository } from '../data/repository';
import { normalizeSnapshot } from '../data/normalize';
import { ResourceMenu } from '../views/projects/ProjectHeader';
import { deliverableMaterials, setMaterialHomeDirectory, writeDeliverable } from '../domain/deliverables';
import { handleAgentRequest } from '../platform/agentService';
import { useSandglassStore } from '../store/useSandglassStore';
import { DeliverableEditor } from '../views/projects/DeliverableEditor';

const store = useSandglassStore;
const initial = store.getState();
const seed = createSeedSnapshot();
const base = { ...seed.projects[0], id: 'crm', links: [], localPaths: [], deliverables: [] };
const { project: a } = writeDeliverable(base, [], 'a', { title: '甲' });
const { project } = writeDeliverable(a, [], 'b', { title: '乙', materials: [
  { kind: 'link', name: '原稿', value: 'https://crm.test/draft', evidence: true },
] });
const original = deliverableMaterials(project, project.deliverables[1])[0];
beforeEach(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); store.setState({ ...seed, projects: [project], notes: [] }); });
afterEach(async () => { cleanup(); await store.getState().flushPersist(); store.setState(initial, true); });

function editor(p = project, index = 0) {
  const close = vi.fn();
  render(<DeliverableEditor project={p} item={p.deliverables[index]} section="materials" onClose={close} />);
  return close;
}
async function sign() {
  await act(() => handleAgentRequest('update_deliverable', { project_id: 'crm', deliverable_id: 'b',
    materials: [{ ...original, name: '签发稿', value: 'https://crm.test/signed' }] }).then(() => {}));
}
function bindOriginal() {
  fireEvent.click(screen.getByRole('combobox', { name: '从项目资料选择' }));
  fireEvent.click(screen.getByRole('option', { name: /原稿/ }));
}

it('甲绑定乙的原稿，MCP 签发后才保存甲，重载两卡共用签发稿且证据独立', async () => {
  const closed = editor();
  bindOriginal();
  await sign();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(closed).toHaveBeenCalledWith('a'));
  await store.getState().flushPersist(true);
  const saved = (await sandglassRepository.load()).projects[0];
  expect(saved.links).toHaveLength(1);
  expect(saved.deliverables.map(d => deliverableMaterials(saved, d))).toEqual([false, true].map(evidence => [
    { ...original, evidence, name: '签发稿', value: 'https://crm.test/signed' },
  ]));
});

it('甲明确改过刚选材料的字段，乙已签发时保留甲的草稿并拒绝覆盖', async () => {
  const closed = editor();
  bindOriginal();
  fireEvent.change(screen.getByLabelText('材料名称 1'), { target: { value: '手改原稿' } });
  await sign();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('发生了变化');
  expect(screen.getByLabelText('材料名称 1')).toHaveValue('手改原稿');
  expect(closed).not.toHaveBeenCalled();
  expect(store.getState().projects[0].links[0].label).toBe('签发稿');
});

it.each([['文件', false, 'file'], ['文件夹', true, 'folder']] as const)('旧路径直接更换为%s，取消保留原绑定，选定后保存实际类型', async (label, directory, kind) => {
  const p = writeDeliverable(project, [], 'a', { materials: [{ kind: 'path', name: '验收资料', value: '~/Documents/验收' }] }).project;
  store.setState({ projects: [p] });
  const closed = editor(p);
  const invoke = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('/tmp/测试材料');
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
  try {
    for (const selected of [false, true]) {
      fireEvent.click(screen.getByRole('combobox', { name: '更换本地材料' }));
      await act(async () => fireEvent.click(screen.getByRole('option', { name: '选择' + label })));
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(selected ? 2 : 1));
      expect(invoke).toHaveBeenLastCalledWith('plugin:dialog|open', { options: { directory, multiple: false } }, undefined);
      await waitFor(() => expect(screen.getByLabelText('链接或路径 1')).toHaveValue(selected ? '/tmp/测试材料' : '~/Documents/验收'));
    }
  } finally { Reflect.deleteProperty(window, '__TAURI_INTERNALS__'); }
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(closed).toHaveBeenCalledWith('a'));
  const saved = store.getState().projects[0];
  expect(deliverableMaterials(saved, saved.deliverables[0])[0]).toMatchObject({ kind, value: '/tmp/测试材料' });
});

it('在另一张卡用文件选择器选中旧卡的 ~/ 文件，重载后项目头显示资料 1', async () => {
  const home = '/Volumes/test/复审帐号';
  setMaterialHomeDirectory(home);
  try {
    const snapshot = normalizeSnapshot({ ...seed, projects: [{ ...project, links: [], deliverables: [
      project.deliverables[0], { ...project.deliverables[1], materialRefs: undefined, localPath: '~/Documents/验收.pdf' },
    ] }] });
    const p = snapshot.projects[0];
    store.setState(snapshot);
    const closed = editor(p);
    fireEvent.click(screen.getByRole('combobox', { name: '材料类型 1' }));
    fireEvent.click(screen.getByRole('option', { name: '本地文件' }));
    const invoke = vi.fn().mockResolvedValue(home + '/Documents/验收.pdf');
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: { invoke } });
    try {
      fireEvent.click(screen.getByRole('button', { name: '选择文件' }));
      await waitFor(() => expect(screen.getByLabelText('链接或路径 1')).toHaveValue(home + '/Documents/验收.pdf'));
      expect(invoke).toHaveBeenCalledWith('plugin:dialog|open', { options: { directory: false, multiple: false } }, undefined);
    } finally { Reflect.deleteProperty(window, '__TAURI_INTERNALS__'); }
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(closed).toHaveBeenCalledWith('a'));
    await store.getState().flushPersist(true);
    const saved = (await sandglassRepository.load()).projects[0];
    expect(saved.deliverables[0].materialRefs[0].id).toBe(saved.deliverables[1].materialRefs[0].id);
    render(<ResourceMenu project={saved} onBind={() => {}} />);
    expect(screen.getByRole('button', { name: '资料 1' })).toBeInTheDocument();
  } finally { setMaterialHomeDirectory(null); }
});
