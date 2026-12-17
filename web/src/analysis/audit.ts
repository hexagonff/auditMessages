import {
  type Decision,
  decisionSchema,
  type Fragment,
  fragmentSize,
  messageLength,
  supported,
} from '../../../shared/ai'
import type { Message } from '../../../shared/message'
import { keyFor, lookup } from '../cache'
import type { Dialog } from '../import/tables'

export type Settings = { from: string; to: string; open: string; close: string }
export const defaults: Settings = { from: '', to: '', open: '09:00', close: '18:00' }
export type Selection = Map<number, string | null>
export type Finding = {
  index: number
  waits: number[]
  tooLong: boolean
  fragment: Fragment
  ids: string[]
  key: string
  decision?: Decision
  cached?: boolean
}

function minutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}
export function workingMinutes(from: number, to: number, settings: Settings) {
  const open = minutes(settings.open)
  const close = minutes(settings.close)
  // Длина рабочего окна одинакова для каждого календарного дня.
  function elapsed(time: number) {
    const d = new Date(time)
    const days = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
    const clock = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
    return days * (close - open) + Math.max(0, Math.min(close - open, clock - open))
  }
  return Math.max(0, Math.round(elapsed(to) - elapsed(from)))
}

export function redact(text: string, names: string[]) {
  let result = text
    .trim()
    .slice(0, 2000)
    .replace(/(?:https?:\/\/|www\.|t\.me\/)\S+|[^\s@]+@[^\s@]+|@[\p{L}\d_.-]+/giu, '[контакт]')
    .replace(/(?:\+?\d[\s().-]*){7,}/g, '[номер] ')
    .replace(
      /(?:меня зовут|мо[её] имя|адрес|улица|ул\.|проспект|город:)\s*[:,-]?\s*[^!?;\n]+/gi,
      '[данные]',
    )
  const words = names
    .flatMap((name) => name.slice(0, 256).split(/\s+/))
    .filter((word) => word.length >= 2)
  if (words.length) {
    const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    result = result.replace(new RegExp(pattern, 'giu'), '[участник]')
  }
  return result
    .replace(/(?:[А-ЯЁA-Z][а-яёa-z]+\s+){1,2}[А-ЯЁA-Z][а-яёa-z]+/gu, '[имя]')
    .trim()
    .slice(0, messageLength)
}

function responseTimes(rows: Message[], settings: Settings) {
  const waits: number[] = []
  let first: Message | undefined
  for (const row of rows) {
    if (row.senderRole === 'client') {
      first ??= row
    } else if (first) {
      waits.push(workingMinutes(first.timestamp, row.timestamp, settings))
      first = undefined
    }
  }
  return waits
}

export async function inspect(
  dialog: Dialog,
  index: number,
  business: string | null,
  settings: Settings,
  demo = false,
): Promise<Finding | undefined> {
  if (
    dialog.participants.length > 2 ||
    (business !== null && !dialog.participants.some((p) => p.id === business)) ||
    (business === null && dialog.participants.length !== 1)
  )
    throw new Error('Проверьте роли участников.')
  const start = settings.from ? Date.parse(`${settings.from}T00:00`) : -Infinity
  const stop = settings.to ? Date.parse(`${settings.to}T23:59:59.999`) : Infinity
  const inPeriod = (row: Message) => row.timestamp >= start && row.timestamp <= stop
  // Лимит относится ко всему чату в файле, даже если период короче.
  if (dialog.messages.length > fragmentSize) {
    if (!dialog.messages.some(inPeriod)) return
    return { index, tooLong: true, waits: [], fragment: [], ids: [], key: '' }
  }
  const rows: Message[] = dialog.messages.filter(inPeriod).map((row) => ({
    ...row,
    senderRole: row.senderId === business ? 'business' : 'client',
  }))
  if (!rows.length) return
  const finding: Finding = {
    index,
    waits: responseTimes(rows, settings),
    tooLong: false,
    fragment: [],
    ids: [],
    key: '',
  }
  const names = [...new Set(dialog.participants.flatMap((p) => [p.name, p.id]))]
  for (const [i, row] of rows.entries()) {
    finding.fragment.push({
      role: row.senderRole === 'business' ? 'business' : 'client',
      id: i + 1,
      text: redact(row.text, names),
    })
    finding.ids.push(row.id)
  }
  if (demo) return finding
  finding.key = await keyFor('decision', [rows, finding.fragment])
  const cached = decisionSchema.safeParse(await lookup(finding.key))
  if (cached.success && supported(cached.data, finding.fragment)) {
    finding.decision = cached.data
    finding.cached = true
  }
  return finding
}

export function isRisk(result: Finding) {
  return (
    result.decision?.outcome === 'lost' &&
    result.decision.confidence >= 0.8 &&
    supported(result.decision, result.fragment)
  )
}

export function categories(findings: Finding[]) {
  const groups = new Map<string, Finding[]>()
  for (const finding of findings) {
    if (!isRisk(finding) || !finding.decision) continue
    const key = finding.decision.category
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[.,!]+$/, '')
      .replace(/\s+/g, ' ')
    const group = groups.get(key) ?? []
    group.push(finding)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)
}
