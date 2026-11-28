import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.DEV_API_TARGET || 'http://localhost:8080';

  return {
    plugins: [react()],
    define: {
      global: 'window',
    },
    // Jen pro `npm run dev`: API i WebSocket jdou přes stejnou adresu jako frontend
    server: {
      proxy: {
        '/v1': { target, changeOrigin: true },
        '/qero-websocket': { target, changeOrigin: true, ws: true },
      },
    },
  };
});
