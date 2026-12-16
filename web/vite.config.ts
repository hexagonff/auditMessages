import { fileURLToPath } from 'node:url'
import devServer from '@hono/vite-dev-server'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath } from 'vite'

export default defineConfig({
  // Zod подключается в Web Worker. Подготовим его до первой загрузки файла.
  optimizeDeps: { include: ['zod'] },
  plugins: [
    react(),
    tailwindcss(),
    devServer({
      entry: normalizePath(fileURLToPath(new URL('../api/src/index.ts', import.meta.url))),
      exclude: [/^(?!\/api(?:\/|$))/],
      injectClientScript: false,
    }),
  ],
})
