import { expect, it } from 'vitest'
import { previewTelegram } from './telegram'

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
