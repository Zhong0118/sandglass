import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createSeedSnapshot } from '../data/seed';
import { MaterialReuse } from '../views/projects/MaterialReuse';
import { useSandglassStore } from '../store/useSandglassStore';

const initial = useSandglassStore.getState();
afterEach(() => { cleanup(); useSandglassStore.setState(initial, true); });
it('按项目计数，点浮层里的项目能打开资料与设置并带上返回位置', () => {
  const p = createSeedSnapshot().projects[0];
  const projects = ['A', 'B', 'C'].map(title => ({
    ...p, id: title, title, status: 'active' as const,
    localPaths: [{ id: 'm', kind: 'file' as const, path: '/work/paper', label: '资料' }],
    deliverables: [{ ...p.deliverables[0], materialRefs: [{ id: 'm', evidence: false }] }],
  }));
  useSandglassStore.setState({ projects, view: 'projects', selectedProjectId: 'A' });
  render(<MaterialReuse projectId="A" kind="file" value="/work/paper" origin={{ label: 'A', projectTarget: { kind: 'context' } }} />);
  fireEvent.click(screen.getByRole('button', { name: '也用于 2 个项目' }));
  fireEvent.click(screen.getByRole('button', { name: 'C' }));
  expect(useSandglassStore.getState()).toMatchObject({ selectedProjectId: 'C', pendingProjectTarget: { kind: 'context' }, backStack: [{ projectId: 'A', projectTarget: { kind: 'context' } }] });
});
