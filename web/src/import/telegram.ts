import { z } from 'zod'
import { type Message, messageSchema } from '../../../shared/message'
import type { Dataset, Dialog } from './tables'

const id = z.union([z.int(), z.string().trim().min(1)]).transform(String)
const chat = z.object({
  id,
  type: z.string().optional(),
  name: z.string().nullish(),
  messages: z.array(z.unknown()),
})

const part = z.union([z.string(), z.object({ text: z.string() })])
const entry = z.object({
  id,
  type: z.literal('message'),
  from_id: id,
  from: z.string().nullish(),
  date_unixtime: z.union([z.string().regex(/^\d{1,10}$/), z.int().min(0).max(9_999_999_999)]),
  text: z
    .union([z.string(), z.array(part)])
    .transform((value) =>
      typeof value === 'string'
        ? value
        : value.map((p) => (typeof p === 'string' ? p : p.text)).join(''),
    )
    .refine((text) => text.trim().length > 0),
})

export function previewTelegram(input: unknown) {
  const parsed = chat.safeParse(input)
  if (!parsed.success) {
    throw new Error('Выберите файл result.json из экспорта одного диалога Telegram.')
  }

  const dialog = readDialog(parsed.data)
  if (!dialog)
    throw new Error('Пока доступна только личная переписка. Выберите чат с одним клиентом.')
  return dialog
}

type Columns = Record<string, string | number>

function readDialog(dialog: z.infer<typeof chat>, columns?: Columns[]) {
  if (dialog.type && dialog.type !== 'personal_chat') return
  const messages: Message[] = []
  const seen = new Set<string>()
  const senders = new Map<string, string>()
  for (const raw of dialog.messages) {
    const result = entry.safeParse(raw)
    if (!result.success || seen.has(result.data.id)) continue
    const row = result.data
    const message = messageSchema.safeParse({
      id: row.id,
      chatId: dialog.id,
      senderId: row.from_id,
      senderRole: 'unknown',
      timestamp: Number(row.date_unixtime) * 1000,
      text: row.text,
    })
    if (!message.success) continue
    seen.add(row.id)
    messages.push(message.data)
    senders.set(row.from_id, row.from?.trim() || senders.get(row.from_id) || row.from_id)
    if (columns && raw && typeof raw === 'object') {
      const fields: Columns = { text: row.text }
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'string' || typeof value === 'number') fields[key] = value
      }
      columns.push(fields)
    }
  }

  if (senders.size > 2) return
  messages.sort((a, b) => a.timestamp - b.timestamp)
  return {
    title: dialog.name?.trim() || 'Диалог Telegram',
    messages,
    participants: Array.from(senders, ([id, name]) => ({ id, name })),
    skipped: dialog.messages.length - messages.length,
  }
}

// При пересмотре полей разбираем те же личные сообщения без профиля и вложенных объектов.
export function telegramColumns(chats: unknown[]) {
  const seen = new Set<string>()
  const records = []
  for (const raw of chats) {
    const parsed = chat.safeParse(raw)
    if (!parsed.success || seen.has(parsed.data.id)) continue
    const messages: Columns[] = []
    if (!readDialog(parsed.data, messages)?.messages.length) continue
    seen.add(parsed.data.id)
    records.push({ id: parsed.data.id, messages })
  }
  return records
}

// В полной выгрузке номер сообщения уникален только внутри родительского чата.
export function previewTelegramList(list: unknown[], userId: unknown): Dataset {
  const dialogs: Dialog[] = []
  const seen = new Set<string>()
  let skipped = 0
  for (const item of list) {
    const parsed = chat.safeParse(item)
    if (!parsed.success || parsed.data.type !== 'personal_chat' || seen.has(parsed.data.id))
      continue
    const dialog = readDialog(parsed.data)
    if (!dialog?.messages.length) continue
    seen.add(parsed.data.id)
    dialogs.push(dialog)
    skipped += dialog.skipped
  }
  if (!dialogs.length)
    throw new Error('В выгрузке Telegram нет личных диалогов с доступными текстовыми сообщениями.')
  const owner = id.safeParse(userId)
  const ownerId = owner.success ? owner.data.replace(/^(\d+)$/, 'user$1') : undefined
  return { dialogs, skipped, telegram: { ownerId, skippedChats: list.length - dialogs.length } }
}
