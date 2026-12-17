import { expect, it } from 'vitest'
import { demo } from '../import/demo'
import { previewTelegram } from '../import/telegram'
import { commonSenders, summarizeDialog } from './dialog'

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

it('предлагает общий аккаунт по ID на всех страницах и не объединяет одноимённых клиентов', () => {
  const dialogs = Array.from({ length: 30 }, (_, i) =>
    previewTelegram({
      ...demo,
      id: i,
      messages: demo.messages.map((m) =>
        m.from_id === 'user1' ? { ...m, from_id: `client-${i}` } : m,
      ),
    }),
  )
  expect(commonSenders(dialogs)).toEqual([
    { id: 'user2', name: 'Цветочная', indices: dialogs.map((_, i) => i) },
  ])
})

it('ставит владельца первым, исключает неоднозначные чаты и не назначает отсутствующего участника', () => {
  const pair = previewTelegram(demo)
  const one = previewTelegram({ ...demo, messages: demo.messages.slice(0, 1) })
  const group = { ...pair, participants: [...pair.participants, { id: 'other', name: 'Гость' }] }
  const options = commonSenders([pair, one, group, pair], 'user2')
  expect(options.map(({ id, indices }) => [id, indices])).toEqual([
    ['user2', [0, 3]],
    ['user1', [0, 1, 3]],
  ])
  expect(commonSenders([pair, group], 'unknown')).toEqual([])
})
