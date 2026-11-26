import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'apply-appearance-before-paint',
      transformIndexHtml: {
        order: 'post',
        handler: (html) =>
          html.replace(
            /<script type="module" crossorigin /,
            '<script type="module" blocking="render" crossorigin ',
          ),
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8765', changeOrigin: true } },
  },
});
