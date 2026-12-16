import { z } from 'zod'
import { type Message, messageSchema } from '../../../shared/message'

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

  const dialog = parsed.data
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
  }

  if ((dialog.type && dialog.type !== 'personal_chat') || senders.size > 2) {
    throw new Error('Пока доступна только личная переписка. Выберите чат с одним клиентом.')
  }
  messages.sort((a, b) => a.timestamp - b.timestamp)
  return {
    title: dialog.name?.trim() || 'Диалог Telegram',
    messages,
    participants: Array.from(senders, ([id, name]) => ({ id, name })),
    skipped: dialog.messages.length - messages.length,
  }
}
