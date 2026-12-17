import { mappingSchema, sampleSchema, supported } from '../../../shared/ai'
import { type Finding, inspect } from '../analysis/audit'
import { keyFor, lookup } from '../cache'
import { demoDecision, demoSource } from './demoAudit'
import type { Choice, Jobs } from './jobs'
import { checkMapping, describe, guess, normalize } from './mapping'
import { type Dataset, readSource, type Table } from './tables'

let tables: Table[] = []
let data: Dataset | undefined
let demo = false

async function preview(table: Table): Promise<Choice> {
  const key = await keyFor('mapping', [table.name, table.headers])
  const cached = mappingSchema.safeParse(await lookup(key))
  let rule = guess(table.headers)
  let saved = false
  if (cached.success) {
    try {
      rule = checkMapping(table, cached.data)
      saved = true
    } catch {
      /* Старая схема больше не подходит. */
    }
  }
  return {
    name: table.name,
    headers: table.headers,
    rows: table.rows.slice(0, 3).map((row) => row.map((cell) => cell.slice(0, 120))),
    total: table.rows.length,
    key,
    rule,
    saved,
    sample: sampleSchema.safeParse(describe(table)).data,
  }
}

type Job = { [K in keyof Jobs]: { method: K; input: Jobs[K]['input'] } }[keyof Jobs]
async function run(job: Job) {
  if (job.method === 'read') {
    demo = job.input === 'demo'
    const source = job.input === 'demo' ? demoSource() : await readSource(job.input)
    if (Array.isArray(source)) {
      tables = source
      return { choices: await Promise.all(source.map(preview)) }
    }
    data = source
    return { choices: [], data }
  }
  if (job.method === 'audit') {
    const findings: Finding[] = []
    for (const [index, business] of job.input.selection) {
      const dialog = data?.dialogs[index]
      if (!dialog) throw new Error('Проверьте выбор диалогов.')
      const result = await inspect(dialog, index, business, job.input.settings, demo)
      if (!result) continue
      if (demo && business === 'user2' && result.ids.length === dialog.messages.length) {
        const decision = demoDecision(index)
        if (supported(decision, result.fragment)) result.decision = decision
      }
      findings.push(result)
    }
    return findings.sort((a, b) => b.priority - a.priority)
  }
  const table = tables[job.input.index]
  if (!table) throw new Error('Выберите таблицу.')
  if (job.method === 'check') return checkMapping(table, job.input.rule)
  data = normalize(table, job.input.rule)
  return data
}

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  try {
    self.postMessage({ result: await run(job) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Ошибка чтения.' })
  }
}
