import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const proxyForPlaywright = process.env.VITE_E2E_PROXY === 'true'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: proxyForPlaywright
    ? {
        proxy: {
          '/api': {
            target: 'http://localhost:5002',
            changeOrigin: true,
            configure: (proxy) => {
              proxy.on('proxyReq', (proxyRequest) => {
                proxyRequest.setHeader('origin', 'http://localhost:5173')
              })
            },
          },
          '/health': {
            target: 'http://localhost:5002',
            changeOrigin: true,
          },
          '/socket.io': {
            target: 'http://localhost:5002',
            changeOrigin: true,
            ws: true,
            configure: (proxy) => {
              proxy.on('proxyReq', (proxyRequest) => {
                proxyRequest.setHeader('origin', 'http://localhost:5173')
              })
            },
          },
        },
      }
    : undefined,
})
