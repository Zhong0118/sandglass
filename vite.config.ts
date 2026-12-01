import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 1430,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // 悬浮小球窗口单独一个入口（2.7.7 U7）
    rollupOptions: {
      input: { main: 'index.html', orb: 'orb.html' },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
