import { bindings, defineConfig, exports } from 'cf/config'
import * as entrypoint from '../api/src/index.ts' with { type: 'cf-worker' }

const name = 'mimo-kassy'
export default defineConfig({
  worker: {
    name,
    entrypoint,
    compatibilityDate: '2026-12-17',
    workersDev: true,
    previewUrls: false,
    assets: { runWorkerFirst: ['/api', '/api/*'] },
    exports: { Quota: exports.durableObject({ storage: 'sqlite' }) },
    env: {
      AI: bindings.ai({ dev: { remote: true } }),
      LIMITS: bindings.durableObject({ worker: name, exportName: 'Quota' }),
    },
  },
})
