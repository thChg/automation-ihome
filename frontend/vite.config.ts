import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const proxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787'
const stripApiPrefix = process.env.VITE_API_PROXY_STRIP_PREFIX === 'true'

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
        ...(stripApiPrefix ? { rewrite: (path) => path.replace(/^\/api/, '') } : {}),
      },
    },
  },
})
