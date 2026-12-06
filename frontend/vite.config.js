import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.TABLEU_API_TARGET || 'http://localhost:5001',
        changeOrigin: true
      },
      '/uploads': {
        target: process.env.TABLEU_API_TARGET || 'http://localhost:5001',
        changeOrigin: true
      },
      '/socket.io': {
        target: process.env.TABLEU_API_TARGET || 'http://localhost:5001',
        changeOrigin: true,
        ws: true
      }
    }
  }
});
