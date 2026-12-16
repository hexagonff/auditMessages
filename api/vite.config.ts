import { defineConfig } from 'vite'

export default defineConfig({
  build: { ssr: 'src/index.ts' },
  ssr: { target: 'webworker', noExternal: true },
})
