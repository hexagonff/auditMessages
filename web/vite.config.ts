import { fileURLToPath } from 'node:url'
import devServer from '@hono/vite-dev-server'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, normalizePath } from 'vite'

import { devBindings } from '../api/src/dev.ts'

export default defineConfig(async ({ mode, command }) => {
  const ai = command === 'serve' && mode === 'workers'
  const env = ai ? loadEnv(mode, fileURLToPath(new URL('../', import.meta.url)), 'MIMO_') : {}
  const bindings = devBindings(env.MIMO_ACCOUNT_ID, env.MIMO_AI_TOKEN)
  if (ai && !bindings.AI)
    throw new Error('Для режима workers нужны MIMO_ACCOUNT_ID и MIMO_AI_TOKEN в .env.local.')
  return {
    cacheDir: ai ? '../node_modules/.vite-workers' : undefined,
    worker: { format: 'es' as const },
    // Подготовим зависимости Web Worker до первого импорта.
    optimizeDeps: { include: ['zod', 'dexie', 'xlsx', 'papaparse', 'fflate'] },
    plugins: [
      react(),
      tailwindcss(),
      command === 'build' &&
        mode === 'cloudflare' &&
        (await import('@cloudflare/vite-plugin')).cloudflare(),
      command === 'serve' &&
        devServer({
          env: bindings,
          entry: normalizePath(fileURLToPath(new URL('../api/src/index.ts', import.meta.url))),
          exclude: [/^(?!\/api(?:\/|$))/],
          injectClientScript: false,
        }),
    ],
  }
})
