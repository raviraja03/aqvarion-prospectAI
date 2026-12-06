import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: { rollupOptions: { input: { main: path.resolve(__dirname, 'index.html'), site: path.resolve(__dirname, 'site.html'), demo: path.resolve(__dirname, 'demo.html') } } },
  // The generated-site frame is sandboxed without allow-same-origin (opaque origin), so its module scripts are
  // fetched cross-origin and need CORS. In production serve /assets/* and /site.html with Access-Control-Allow-Origin: *.
  preview: { cors: true },
  server: {
    port: 5173,
    cors: true,
    // Dev: forward API calls to the Express backend so no CORS setup is needed.
    proxy: { '/api': { target: process.env.VITE_DEV_API_TARGET ?? 'http://localhost:4000', changeOrigin: true } },
  },
})
