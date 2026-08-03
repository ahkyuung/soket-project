import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // /api 요청을 소켓 서버(Express)로 전달 — CORS 설정 없이 개발 가능
      '/api': 'http://localhost:4000',
    },
  },
})
