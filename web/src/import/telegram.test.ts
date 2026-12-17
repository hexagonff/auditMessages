import { expect, it } from 'vitest'
import { readSource } from './tables'
import { previewTelegram, previewTelegramList } from './telegram'

const row = {
  id: 1,
  type: 'message',
  from_id: 'user12',
  from: 'Магазин',
  date_unixtime: '1700000000',
  text: ' В наличии!\n',
}

it('сохраняет текст и оставляет определение ролей пользователю', () => {
  const preview = previewTelegram({
    id: 42,
    name: 'Заказ',
    messages: [
      row,
      {
        ...row,
        id: 2,
        from_id: 'user34',
        from: null,
        text: ['  Беру', { type: 'bold', text: ' два' }, '!\n'],
      },
      { ...row, id: 3, date_unixtime: 1700000005 },
    ],
  })
  expect(preview.title).toBe('Заказ')
  expect(preview.skipped).toBe(0)
  expect(preview.messages[0]).toEqual({
    id: '1',
    chatId: '42',
    senderId: 'user12',
    senderRole: 'unknown',
    timestamp: 1700000000000,
    text: row.text,
  })
  expect(preview.messages[1]?.text).toBe('  Беру два!\n')
  expect(preview.participants).toEqual([
    { id: 'user12', name: 'Магазин' },
    { id: 'user34', name: 'user34' },
  ])
})

it('считает пропуски и сохраняет первую корректную запись с данным id', () => {
  const messages = [
    null,
    { ...row, type: 'service' },
    { ...row, date_unixtime: 'вчера' },
    { ...row, from_id: '' },
    { ...row, text: '  ' },
    { ...row, text: ['текст', {}] },
    row,
    { ...row, id: '1', text: 'дубль' },
  ]
  const preview = previewTelegram({ id: 42, messages })
  expect(preview.skipped).toBe(7)
  expect(preview.messages.map((message) => message.text)).toEqual([row.text])
})

it('сортирует сообщения по времени и исключает групповые чаты', () => {
  const messages = [row, { ...row, id: 2, date_unixtime: '1699999999' }]
  const preview = previewTelegram({ id: 42, type: 'personal_chat', messages })
  expect(preview.messages.map((message) => message.id)).toEqual(['2', '1'])
  expect(() => previewTelegram({ id: 42, type: 'private_group', messages })).toThrow(
    'личная переписка',
  )
})

it('отличает пустой диалог от неподдерживаемого формата', () => {
  expect(previewTelegram({ id: 42, messages: [] }).messages).toEqual([])
  expect(() => previewTelegram({ chats: { list: [] } })).toThrow('одного диалога Telegram')
})

it('узнаёт полную выгрузку Telegram до сопоставления полей и сохраняет обе стороны каждого чата', async () => {
  const list = Array.from({ length: 30 }, (_, i) => ({
    id: 100 + i,
    type: 'personal_chat',
    name: `Покупатель ${i}`,
    messages: [
      { ...row, from_id: `user${100 + i}`, from: 'Покупатель', text: 'Есть в наличии?' },
      { ...row, id: 2, date_unixtime: '1700000060', text: [' Да', { text: '!' }] },
    ],
  }))
  const json = JSON.stringify({ personal_information: { user_id: 12 }, chats: { list } })
  const data = await readSource(new File([json], 'export.json'))
  if (Array.isArray(data)) throw new Error('Выгрузка попала в общий импорт таблиц')
  expect(data.telegram).toEqual({ ownerId: 'user12', skippedChats: 0 })
  expect(data.dialogs).toHaveLength(30)
  expect(data.skipped).toBe(0)
  for (const [i, dialog] of data.dialogs.entries()) {
    expect(dialog.title).toBe(`Покупатель ${i}`)
    expect(dialog.messages).toMatchObject([
      { id: '1', chatId: String(100 + i), senderId: `user${100 + i}`, senderRole: 'unknown' },
      { id: '2', chatId: String(100 + i), senderId: 'user12', senderRole: 'unknown', text: ' Да!' },
    ])
  }
})

it('в полной выгрузке пропускает неподходящие чаты, дубли и повреждённые записи', () => {
  const personal = { id: 1, type: 'personal_chat', messages: [row, null, row] }
  const invalid = [
    null,
    { ...personal, type: 'private_group' },
    { ...personal, type: 'public_channel' },
    { ...personal, type: undefined },
    { ...personal, messages: [] },
    {
      ...personal,
      messages: [row, { ...row, id: 2, from_id: 'a' }, { ...row, id: 3, from_id: 'b' }],
    },
  ]
  const data = previewTelegramList([...invalid, personal, personal], undefined)
  expect(data.dialogs).toHaveLength(1)
  expect(data.dialogs[0]?.messages).toHaveLength(1)
  expect(data.skipped).toBe(2)
  expect(data.telegram?.skippedChats).toBe(invalid.length + 1)
  expect(data.telegram?.ownerId).toBeUndefined()
  expect(() => previewTelegramList(invalid, undefined)).toThrow('нет личных диалогов')
})
