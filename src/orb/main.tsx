import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { OrbApp } from './OrbApp';

// 小条窗口单独一个入口：不加载工作台和数据层，只读计时器和主窗口广播
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OrbApp />
  </StrictMode>,
);
