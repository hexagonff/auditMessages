import {
  type Decision,
  decisionSchema,
  type Fragment,
  fragmentSize,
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
  pending: number
  requests: number
  waits: number[]
  anchors: string[]
  priority: number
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
    .slice(0, 280)
}

function summary(dialog: Dialog, business: string | null, settings: Settings) {
  const start = settings.from ? Date.parse(`${settings.from}T00:00`) : 0
  const stop = settings.to ? Date.parse(`${settings.to}T23:59:59.999`) : Infinity
  const rows: Message[] = []
  const waits: number[] = []
  const anchors: string[] = []
  let first: Message | undefined
  let pending = 0
  let lastClient = -1
  for (const row of dialog.messages) {
    if (row.timestamp < start || row.timestamp > stop) continue
    const senderRole = row.senderId === business ? 'business' : 'client'
    if (senderRole === 'client') {
      first ??= row
      pending++
      lastClient = rows.length
    } else if (first) {
      const wait = workingMinutes(first.timestamp, row.timestamp, settings)
      waits.push(wait)
      anchors.push(first.id, row.id)
      first = undefined
      pending = 0
    }
    rows.push({ ...row, senderRole })
  }
  if (first) anchors.push(first.id)
  return { rows, waits, anchors, pending, lastClient }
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
  const { rows, waits, anchors, pending, lastClient } = summary(dialog, business, settings)
  if (!rows.length) return
  const recent = rows.slice(-fragmentSize)
  const signal = recent.some((m) =>
    /дорог|отказ|не (?:буду|беру|подходит|устраивает)|передум|отмен|в другом|нет в наличии|не можем|не сможем|не получится|не осталось|купил.{1,60}друг|не успе|слишком|не удалось|почему|неудоб|жаль|не смог/i.test(
      m.text,
    ),
  )
  const neutral = /^(?:спасибо|благодарю|хорошо|ок|оплатил[аи]?|принято)[.!,\s]*$/i.test(
    rows.at(-1)?.text ?? '',
  )
  const priority =
    lastClient < 0 ? 0 : signal ? 3 : pending && !neutral ? 2 : waits.some((n) => n >= 60) ? 1 : 0
  const finding: Finding = {
    index,
    waits,
    anchors,
    pending,
    requests: waits.length + Number(pending > 0),
    priority,
    fragment: [],
    ids: [],
    key: '',
  }
  // В демо есть готовые оценки и для обычных покупок без признаков проблемы.
  if (!priority && (!demo || lastClient < 0)) return finding
  const names = [...new Set(dialog.participants.flatMap((p) => [p.name, p.id]))]
  const context = recent.some((m) => m.senderRole === 'client')
    ? recent
    : [rows[lastClient] as Message, ...recent.slice(1 - fragmentSize)]
  for (const [i, row] of context.entries()) {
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
