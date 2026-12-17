import type { Mapping, Sample } from '../../../shared/ai'
import type { Finding, Selection, Settings } from '../analysis/audit'
import type { Dataset } from './tables'

export type Choice = {
  name: string
  headers: string[]
  rows: string[][]
  total: number
  key: string
  rule: Mapping
  saved: boolean
  sample?: Sample
}
export type Jobs = {
  read: { input: File | 'demo'; output: { choices: Choice[]; data?: Dataset } }
  remap: { input: undefined; output: Choice[] }
  check: { input: { index: number; rule: Mapping }; output: Mapping }
  apply: { input: { index: number; rule: Mapping }; output: Dataset }
  audit: { input: { selection: Selection; settings: Settings }; output: Finding[] }
}

export class ImportTask {
  private worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' })
  private pending = false
  stop() {
    this.worker.terminate()
  }

  run<K extends keyof Jobs>(method: K, input: Jobs[K]['input']) {
    return new Promise<Jobs[K]['output']>((resolve, reject) => {
      if (this.pending) return reject(new Error('Чтение уже запущено.'))
      this.pending = true
      this.worker.onmessage = ({ data }) => {
        this.pending = false
        if (data.error) reject(new Error(data.error))
        else resolve(data.result)
      }
      this.worker.onerror = () => {
        this.pending = false
        reject(new Error('Не удалось обработать файл. Попробуйте загрузить его ещё раз.'))
      }
      this.worker.postMessage({ method, input })
    })
  }
}
