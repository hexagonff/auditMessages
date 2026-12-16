import { expect, it } from 'vitest'
import { demo } from '../import/demo'
import { previewTelegram } from '../import/telegram'
import { summarizeDialog } from './dialog'

const { messages } = previewTelegram(demo)

it('показывает сообщения клиента после последнего ответа бизнеса', () => {
  expect(summarizeDialog(messages, 'user2')).toEqual({
    clientMessages: 2,
    businessMessages: 1,
    pending: 1,
  })
  expect(summarizeDialog(messages, 'user1').pending).toBe(0)
})

it('учитывает односторонний диалог и пустой файл', () => {
  expect(summarizeDialog(messages.slice(0, 1), null).pending).toBe(1)
  expect(summarizeDialog([], null).pending).toBe(0)
})
