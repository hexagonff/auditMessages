import { z } from 'zod'
import { messageSchema } from '../../../shared/message'
import type { Dataset, Dialog, Table } from './tables'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// В некоторых выгрузках Meta каждый байт UTF-8 записан отдельным символом Latin-1.
function decode(value: string) {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/.test(value) || /[\u0100-\uffff]/.test(value)) return value
  try {
    return utf8.decode(Uint8Array.from(value, (char) => char.charCodeAt(0)))
  } catch {
    return value
  }
}

const name = z.string().trim().min(1).max(512).transform(decode)
const participants = z.array(z.object({ name }))
const entry = z.object({
  sender_name: name,
  timestamp_ms: z
    .union([
      z
        .int()
        .min(1e11)
        .max(1e13 - 1),
      z.string().regex(/^[1-9]\d{11,12}$/),
    ])
    .transform(Number),
  content: z
    .string()
    .refine((value) => value.trim().length > 0)
    .transform(decode),
  is_unsent: z.literal(false).optional(),
  message_id: z.union([z.string().trim().min(1), z.int()]).optional(),
})

type Thread = {
  messages: unknown[]
  participants?: unknown
  thread_path?: unknown
  title?: unknown
}

export function isInstagram(value: unknown): value is Thread {
  if (
    !value ||
    typeof value !== 'object' ||
    !('messages' in value) ||
    !Array.isArray(value.messages)
  )
    return false
  const path = 'thread_path' in value && typeof value.thread_path === 'string'
  const people = 'participants' in value && Array.isArray(value.participants)
  return (
    (path && people) ||
    ((path || people) &&
      value.messages.some(
        (row) => row && typeof row === 'object' && 'sender_name' in row && 'timestamp_ms' in row,
      ))
  )
}

type Part = { thread: Thread; folder: string }

function readDialog(chatId: string, parts: Thread[]): Dialog | undefined {
  const names = new Set<string>()
  const seen = new Set<string>()
  const messages: Dialog['messages'] = []
  let total = 0
  let title = ''
  for (const part of parts) {
    if (part.participants !== undefined) {
      if (!Array.isArray(part.participants) || part.participants.length > 2) return
      const people = participants.safeParse(part.participants)
      if (!people.success || new Set(people.data.map((p) => p.name)).size !== people.data.length)
        return
      for (const person of people.data) names.add(person.name)
    }
    if (!title && typeof part.title === 'string') title = decode(part.title.trim())
    total += part.messages.length
    // Внутри части Instagram выдаёт сначала новые сообщения.
    for (let i = part.messages.length - 1; i >= 0; i--) {
      const result = entry.safeParse(part.messages[i])
      if (!result.success) continue
      const { sender_name, timestamp_ms, content, message_id } = result.data
      names.add(sender_name)
      if (names.size > 2) return
      const id = message_id != null ? `id:${message_id}` : undefined
      const key = id ?? JSON.stringify([timestamp_ms, sender_name, content])
      if (seen.has(key)) continue
      seen.add(key)
      messages.push(
        messageSchema.parse({
          id: id ?? String(messages.length + 1),
          chatId,
          senderId: sender_name,
          senderRole: 'unknown',
          timestamp: timestamp_ms,
          text: content,
        }),
      )
    }
  }
  if (!messages.length || names.size > 2) return
  messages.sort((a, b) => a.timestamp - b.timestamp)
  return {
    title: title || 'Диалог Instagram',
    participants: Array.from(names, (id) => ({ id, name: id })),
    messages,
    skipped: total - messages.length,
  }
}

export function instagramSource(
  parts: Part[],
  asTable: boolean,
  skippedFiles = 0,
): Dataset | Table[] {
  const groups = new Map<string, Thread[]>()
  let records = 0
  for (const { thread, folder } of parts) {
    records += thread.messages.length
    const path = typeof thread.thread_path === 'string' && thread.thread_path.trim()
    const id = path || folder || 'instagram'
    if (records > 200000 || id.length > 1024)
      throw new Error('Слишком большая выгрузка Instagram. Выберите меньше диалогов.')
    const group = groups.get(id) ?? []
    group.push(thread)
    groups.set(id, group)
  }
  const dialogs: Dialog[] = []
  let skipped = 0
  for (const [id, threads] of groups) {
    const dialog = readDialog(id, threads)
    if (!dialog) continue
    dialogs.push(dialog)
    skipped += dialog.skipped
  }
  if (!dialogs.length)
    throw new Error(
      'В выгрузке Instagram нет личных диалогов с доступными текстовыми сообщениями. Проверьте участников и формат JSON.',
    )
  if (asTable)
    return [
      {
        name: 'Instagram · сообщения',
        headers: ['chat_id', 'message_id', 'sender_name', 'timestamp_ms', 'content'],
        rows: dialogs.flatMap(({ messages }) =>
          messages.map((m) => [m.chatId, m.id, m.senderId, String(m.timestamp), m.text]),
        ),
        skipped,
      },
    ]
  return {
    dialogs,
    skipped,
    instagram: { skippedChats: groups.size - dialogs.length, skippedFiles },
  }
}

export async function instagramZip(file: File, asTable: boolean) {
  const { unzipSelected } = await import('./zip')
  let files: Record<string, Uint8Array>
  try {
    files = unzipSelected(
      new Uint8Array(await file.arrayBuffer()),
      /(?:^|\/)message_\d+\.json$/i,
      4096,
    )
  } catch {
    throw new Error(
      'Не удалось прочитать ZIP Instagram. Проверьте архив. Лимиты — 4096 файлов и 16 МБ распакованных сообщений.',
    )
  }
  const parts: Part[] = []
  let skippedFiles = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  // Сначала старые части чата, чтобы порядок файлов в ZIP не менял ID и ключ кеша.
  const paths = Object.keys(files)
  const partNumber = (path: string) => Number(path.match(/_(\d+)\.json$/i)?.[1])
  paths.sort((a, b) => partNumber(b) - partNumber(a))
  for (const path of paths) {
    try {
      const thread: unknown = JSON.parse(decoder.decode(files[path]))
      if (isInstagram(thread)) {
        parts.push({ thread, folder: path.slice(0, path.lastIndexOf('/') + 1) })
        continue
      }
    } catch {
      // Повреждение одной части не должно скрывать остальные диалоги.
    }
    skippedFiles++
  }
  if (!parts.length)
    throw new Error(
      'В ZIP не найдены сообщения Instagram. Выберите архив с файлами message_1.json в формате JSON.',
    )
  return instagramSource(parts, asTable, skippedFiles)
}
