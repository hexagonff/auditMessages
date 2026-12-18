import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { defaults, inspect } from '../analysis/audit'
import { commonSenders, selectAccount } from '../analysis/dialog'
import { checkMapping, describe, guess, normalize } from './mapping'
import { readSource } from './tables'

const question = {
  sender_name: 'Гость',
  timestamp_ms: 1700000000123,
  content: '  Есть букет? 🌷\n',
}
const answer = { sender_name: 'Магазин', timestamp_ms: '1700000240123', content: 'Да!' }
const chat = {
  thread_path: 'inbox/guest_1',
  title: 'Гость',
  participants: [{ name: 'Гость' }, { name: 'Магазин' }],
  messages: [answer, question],
}
const json = (data: unknown) => new File([JSON.stringify(data)], 'message_1.json')
const zip = (files: Record<string, unknown>) => {
  const entries = Object.entries(files).map(([name, data]) => [
    name,
    data instanceof Uint8Array ? data : strToU8(JSON.stringify(data)),
  ])
  return new File([new Uint8Array(zipSync(Object.fromEntries(entries)))], 'export.ZIP')
}
async function load(file: File) {
  const data = await readSource(file)
  if (Array.isArray(data)) throw new Error('Выгрузка попала в общий импорт таблиц')
  return data
}

it('узнаёт JSON Instagram по полям, сохраняет миллисекунды, текст и неизвестные роли', async () => {
  const data = await load(new File([JSON.stringify(chat)], 'renamed.json'))
  expect(data.instagram).toEqual({ skippedChats: 0, skippedFiles: 0 })
  expect(data.dialogs).toMatchObject([
    {
      title: 'Гость',
      messages: [
        {
          chatId: chat.thread_path,
          senderId: 'Гость',
          senderRole: 'unknown',
          timestamp: question.timestamp_ms,
          text: question.content,
        },
        {
          chatId: chat.thread_path,
          senderId: 'Магазин',
          senderRole: 'unknown',
          timestamp: Number(answer.timestamp_ms),
          text: 'Да!',
        },
      ],
    },
  ])
  const [dialog] = data.dialogs
  if (!dialog) throw new Error()
  expect((await inspect(dialog, 0, 'Магазин', defaults))?.waits).toEqual([4])
})

it('восстанавливает байты UTF-8 в именах, заголовках и тексте, не меняет обычный Unicode', async () => {
  const encoded = Buffer.from(JSON.stringify(chat), 'utf8').toString('latin1')
  expect(await load(json(JSON.parse(encoded)))).toEqual(await load(json(chat)))
  const original = 'Été Ð© и 🌷'
  const data = await load(json({ ...chat, messages: [{ ...question, content: original }] }))
  expect(data.dialogs[0]?.messages[0]?.text).toBe(original)
})

it('объединяет части по диалогу, исключает повторы, группы и повреждённые записи', async () => {
  const root = 'your_instagram_activity/messages/inbox/'
  const file = zip({
    [`${root}guest_1/message_1.json`]: chat,
    [`${root}guest_1/message_2.json`]: {
      ...chat,
      messages: [
        question,
        null,
        { ...answer, timestamp_ms: 'вчера' },
        { ...answer, content: ' ' },
        { ...answer, sender_name: '' },
        { ...answer, is_unsent: true },
        { ...answer, content: undefined, photos: [{ uri: 'photo.jpg' }] },
        { ...question, content: 'Здравствуйте', timestamp_ms: question.timestamp_ms - 1000 },
      ],
    },
    [`${root}guest_2/message_1.json`]: {
      title: 'Второй',
      participants: [{ name: 'Второй' }, { name: 'Магазин' }],
      messages: [{ ...question, sender_name: 'Второй' }],
    },
    [`${root}group/message_1.json`]: {
      ...chat,
      thread_path: 'group',
      participants: [...chat.participants, { name: 'Третий' }],
    },
    [`${root}empty/message_1.json`]: { ...chat, thread_path: 'empty', messages: [] },
    [`${root}guest_2/message_2.json`]: strToU8('{'),
    'profile.json': chat,
    '../message_1.json': { ...chat, thread_path: 'invalid' },
  })
  const data = await load(file)
  expect(data.instagram).toEqual({ skippedChats: 2, skippedFiles: 1 })
  expect(data.dialogs).toHaveLength(2)
  expect(data.skipped).toBe(7)
  expect(data.dialogs[0]?.messages.map((m) => m.text)).toEqual([
    'Здравствуйте',
    question.content,
    'Да!',
  ])
  const [business] = commonSenders(data.dialogs)
  const unanswered = data.dialogs[1]
  if (!business || !unanswered) throw new Error()
  expect(business.id).toBe('Магазин')
  expect(selectAccount(business)).toEqual(
    new Map([
      [0, 'Магазин'],
      [1, 'Магазин'],
    ]),
  )
  expect((await inspect(unanswered, 1, business.id, defaults))?.waits).toEqual([])
  const tables = await readSource(file, true)
  if (!Array.isArray(tables) || !tables[0]) throw new Error()
  const [table] = tables
  expect(table.rows).toHaveLength(4)
  expect(JSON.stringify(describe(table))).not.toMatch(/Гость|букет|Магазин|inbox/)
  const rule = checkMapping(table, guess(table.headers))
  expect(normalize(table, rule).dialogs.map((d) => d.messages)).toEqual(
    data.dialogs.map((d) => d.messages),
  )
})

it('сохраняет порядок сообщений и ID при перепаковке ZIP и загрузке тех же сообщений одним файлом', async () => {
  const first = { 'inbox/guest/message_1.json': { ...chat, messages: [answer] } }
  const second = { 'inbox/guest/message_2.json': { ...chat, messages: [question] } }
  const expected = await load(json(chat))
  expect(await load(zip({ ...first, ...second }))).toEqual(expected)
  expect(await load(zip({ ...second, ...first }))).toEqual(expected)
})

it('различает чаты в разных папках без thread_path и сообщения в одной миллисекунде', async () => {
  const thread = {
    ...chat,
    thread_path: undefined,
    messages: [{ ...question, content: 'Второе' }, question, question],
  }
  const data = await load(zip({ 'a/message_1.json': thread, 'b/message_1.json': thread }))
  expect(data.dialogs).toHaveLength(2)
  for (const dialog of data.dialogs) {
    expect(dialog.messages.map((m) => m.text)).toEqual([question.content, 'Второе'])
    expect(new Set(dialog.messages.map((m) => m.id)).size).toBe(2)
  }
})

it('отклоняет групповые чаты, неразличимых участников, пустые и чужие архивы', async () => {
  await expect(
    load(json({ ...chat, messages: [...chat.messages, { ...answer, sender_name: 'Третий' }] })),
  ).rejects.toThrow('личных')
  await expect(
    load(json({ ...chat, participants: [{ name: 'Гость' }, { name: 'Гость' }] })),
  ).rejects.toThrow('личных')
  await expect(load(json({ ...chat, messages: [] }))).rejects.toThrow('текстовыми')
  await expect(
    load(zip({ 'message_1.json': { messages: [] }, 'profile.json': chat })),
  ).rejects.toThrow('ZIP')
  await expect(load(new File(['broken'], 'bad.zip'))).rejects.toThrow('ZIP')
  const crm = await readSource(json({ messages: chat.messages, title: 'CRM' }))
  expect(Array.isArray(crm)).toBe(true)
})

it('ограничивает суммарную распаковку JSON и не распаковывает медиа', async () => {
  const bytes = new Uint8Array(9 * 1024 * 1024)
  const large = { 'message_1.json': chat, 'message_2.json': bytes, 'message_3.json': bytes }
  await expect(load(zip(large))).rejects.toThrow('16 МБ')
  const data = await load(zip({ 'message_1.json': chat, 'a.jpg': bytes, 'b.jpg': bytes }))
  expect(data.dialogs).toHaveLength(1)
})
