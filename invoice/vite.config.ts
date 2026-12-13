import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const here = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  base: '/',
  plugins: [react()],
  resolve: {
    alias: [
      // Shared @preyone/ui lives at the repo root; pin react to this app's
      // copy so shared files never resolve a second React instance.
      { find: /^react$/, replacement: path.resolve(here, 'node_modules/react/index.js') },
      {
        find: /^react\/jsx-runtime$/,
        replacement: path.resolve(here, 'node_modules/react/jsx-runtime.js'),
      },
      {
        find: /^react-dom$/,
        replacement: path.resolve(here, 'node_modules/react-dom/index.js'),
      },
      {
        find: /^@preyone\/ui$/,
        replacement: path.resolve(here, '../shared/ui/src/index.ts'),
      },
      {
        find: /^@preyone\/ui\/(.*)$/,
        replacement: path.resolve(here, '../shared/ui/src/$1'),
      },
    ],
  },
  server: {
    port: 5176,
    proxy: { '/api': 'http://localhost:3000' },
  },
})
