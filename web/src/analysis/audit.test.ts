import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import type { Decision } from '../../../shared/ai'
import { remember } from '../cache'
import { previewTelegram } from '../import/telegram'
import { categories, defaults, inspect, isRisk, redact, workingMinutes } from './audit'

const time = (day: number, hour: number, minute = 0) =>
  new Date(2026, 1, day, hour, minute).getTime()
const rows = [
  ['A', time(2, 17, 50), 'Когда доставка?'],
  ['A', time(2, 17, 55), 'И сколько стоит?'],
  ['B', time(3, 9, 20), 'Вечером'],
  ['A', time(3, 9, 25), 'Не беру, слишком дорого.'],
  ['A', time(3, 9, 26), 'Отмена.'],
] as const
const dialog = previewTelegram({
  id: 42,
  messages: rows.map(([from_id, date, text], i) => ({
    from_id,
    type: 'message',
    id: i + 1,
    date_unixtime: date / 1000,
    text,
  })),
})
const decision: Decision = {
  outcome: 'lost',
  refusal: 'Не беру',
  intent: 'Заказ',
  category: 'Цена',
  reason: 'Дорого',
  evidence: [4],
  confidence: 0.91,
}

it('считает только рабочие минуты на границах и между днями', () => {
  expect(workingMinutes(time(1, 18), time(2, 9), defaults)).toBe(0)
  expect(workingMinutes(time(1, 8), time(1, 19), defaults)).toBe(540)
  expect(workingMinutes(time(1, 17, 30), time(3, 9, 30), defaults)).toBe(600)
})
it('считает серию клиента один раз, исключает другие дни и проверяет роли', async () => {
  const result = await inspect(dialog, 0, 'B', defaults, true)
  expect(result).toMatchObject({
    pending: 2,
    waits: [30],
    requests: 2,
    priority: 3,
    anchors: ['1', '3', '4'],
  })
  expect(await inspect(dialog, 0, 'B', { ...defaults, from: '2026-02-03' }, true)).toMatchObject({
    requests: 1,
    waits: [],
  })
  expect(await inspect(dialog, 0, 'B', { ...defaults, to: '2026-02-01' }, true)).toBeUndefined()
  await expect(inspect(dialog, 0, 'C', defaults)).rejects.toThrow('роли')
  await expect(inspect(dialog, 0, null, defaults)).rejects.toThrow('роли')
})
it('не записывает молчание, покупку и неопределённые исходы в потери', async () => {
  const item = await inspect(dialog, 0, 'B', defaults, true)
  if (!item) throw new Error()
  expect(isRisk(item)).toBe(false)
  const lost = { ...item, decision }
  const similar = { ...item, index: 1, decision: { ...decision, category: 'цена.' } }
  const ignored = [
    { ...decision, confidence: 0.5 },
    { ...decision, outcome: 'won' as const },
    { ...decision, outcome: 'unknown' as const },
  ].map((d) => ({ ...item, decision: d }))
  expect(categories([lost, similar, ...ignored])).toEqual([[lost, similar]])
})
it('маскирует контакты в копии и сверяет кеш с исходными данными и номерами', async () => {
  const input = 'Тест Имя +7 (000) 000-00-00 test@example.org @user https://example.org'
  expect(redact(input, ['Имя'])).not.toMatch(/Имя|example|000|user/)
  const original = structuredClone(dialog)
  const item = await inspect(dialog, 0, 'B', defaults)
  if (!item) throw new Error()
  expect(dialog).toEqual(original)
  await remember(item.key, { ...decision, evidence: [6] })
  expect((await inspect(dialog, 0, 'B', defaults))?.decision).toBeUndefined()
  await remember(item.key, decision)
  expect(await inspect(dialog, 0, 'B', defaults)).toMatchObject({ cached: true, decision })
  const changed = structuredClone(dialog)
  changed.messages.pop()
  expect((await inspect(changed, 0, 'B', defaults))?.cached).toBeUndefined()
  expect((await inspect(dialog, 0, 'B', defaults, true))?.decision).toBeUndefined()
})
