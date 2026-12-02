import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { clearSessionState } from '../hooks/useSessionState';

// 页面在内存里记住的视角、筛选和本机偏好不跨测试
afterEach(() => {
  clearSessionState();
  if (typeof window !== 'undefined') window.localStorage.clear();
});
