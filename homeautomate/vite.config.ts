import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/',
  plugins: [react()],
  build: {
    // Keep React in its own long-lived chunk so app-only deploys do not bust
    // the vendor cache for returning visitors.
    rollupOptions: {
      output: {
        // Rolldown (Vite 8) takes a function here, not Rollup's object form.
        manualChunks: (id: string) =>
          id.includes('node_modules/react') ||
          id.includes('node_modules/react-dom') ||
          id.includes('node_modules/scheduler')
            ? 'vendor'
            : undefined,
      },
    },
  },
  server: {
    port: 5177,
    proxy: {
      '/api': { target: 'http://localhost:3000', ws: true },
    },
  },
})
