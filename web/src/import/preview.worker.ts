import { mappingSchema, sampleSchema, supported } from '../../../shared/ai'
import { type Finding, inspect } from '../analysis/audit'
import { keyFor, lookup } from '../cache'
import { demoDecision, demoSource } from './demoAudit'
import type { Choice, Jobs } from './jobs'
import { checkMapping, describe, guess, normalize } from './mapping'
import { type Dataset, readSource, type Table } from './tables'

let tables: Table[] = []
let data: Dataset | undefined
let telegramFile: File | undefined
let original: Dataset | undefined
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
    if (job.input !== 'demo') telegramFile = job.input
    return { choices: [], data }
  }
  if (job.method === 'remap') {
    if (!telegramFile || demo) throw new Error('Нет файла для подбора полей.')
    const source = await readSource(telegramFile, true)
    if (!Array.isArray(source)) throw new Error('Не удалось прочитать таблицу сообщений.')
    const choices = await Promise.all(source.map(preview))
    original = data
    tables = source
    telegramFile = undefined
    return choices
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
  const { rule } = job.input
  const { headers } = table
  // При подтверждении штатных полей сохраняем имена, названия чатов и владельца выгрузки.
  data =
    original &&
    headers[rule.chat] === '↑.id' &&
    headers[rule.id] === 'id' &&
    headers[rule.text] === 'text' &&
    headers[rule.time] === 'date_unixtime' &&
    headers[rule.sender] === 'from_id'
      ? original
      : normalize(table, rule)
  return data
}

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  try {
    self.postMessage({ result: await run(job) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Ошибка чтения.' })
  }
}
