import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import type { Decision } from '../../../shared/ai'
import { remember } from '../cache'
import { previewTelegram } from '../import/telegram'
import { categories, defaults, inspect, isRisk, redact } from './audit'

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

it('учитывает весь день от полуночи до последней секунды включительно', async () => {
  const day = previewTelegram({
    id: 8,
    messages: [time(1, 23, 59), time(2, 0), time(2, 23, 59) + 59000, time(3, 0)].map((t, i) => ({
      id: i + 1,
      from_id: i % 2 ? 'A' : 'B',
      type: 'message',
      date_unixtime: t / 1000,
      text: 'Тест',
    })),
  })
  expect(await inspect(day, 0, 'B', { from: '2026-02-02', to: '2026-02-02' }, true)).toMatchObject({
    ids: ['2', '3'],
    waits: [1440],
  })
})
it('считает время от первой реплики до ответа вместе с ночью и проверяет роли', async () => {
  const result = await inspect(dialog, 0, 'B', defaults, true)
  expect(result).toMatchObject({
    waits: [930],
    ids: ['1', '2', '3', '4', '5'],
  })
  expect(await inspect(dialog, 0, 'B', { ...defaults, from: '2026-02-03' }, true)).toMatchObject({
    ids: ['3', '4', '5'],
    waits: [],
  })
  expect(await inspect(dialog, 0, 'B', { ...defaults, to: '2026-02-01' }, true)).toBeUndefined()
  await expect(inspect(dialog, 0, 'C', defaults)).rejects.toThrow('роли')
  await expect(inspect(dialog, 0, null, defaults)).rejects.toThrow('роли')
})

it('готовит к проверке и обычный диалог с быстрым ответом, и чаты с одной стороной', async () => {
  const chat = previewTelegram({
    id: 21,
    messages: ['Когда доставка?', 'Завтра', 'Спасибо!'].map((text, i) => ({
      id: i + 1,
      from_id: i === 1 ? 'B' : 'A',
      type: 'message',
      date_unixtime: time(2, 10, i) / 1000,
      text,
    })),
  })
  expect(await inspect(chat, 0, 'B', defaults, true)).toMatchObject({
    waits: [1],
    fragment: [{ role: 'client' }, { role: 'business' }, { role: 'client' }],
  })
  const single = conversation(1, 'Спасибо!')
  for (const business of ['A', null]) {
    expect(await inspect(single, 1, business, defaults, true)).toMatchObject({
      waits: [],
      fragment: [{ id: 1, text: 'Спасибо!', role: business ? 'business' : 'client' }],
    })
  }
})

function conversation(length: number, first = 'Не беру, слишком дорого. @client') {
  return previewTelegram({
    id: 70,
    messages: Array.from({ length }, (_, i) => ({
      id: 100 + i,
      from_id: i % 2 ? 'B' : 'A',
      type: 'message',
      date_unixtime: time(i < 50 ? 2 : 3, 10, i) / 1000,
      text: i === 0 ? first : `Реплика ${i + 1}`,
    })),
  })
}

it('включает все 50 сообщений по порядку и видит причину отказа в начале чата', async () => {
  const full = conversation(50)
  const item = await inspect(full, 0, 'B', defaults)
  if (!item) throw new Error()
  expect(item.tooLong).toBe(false)
  expect(item.waits).toEqual(Array(25).fill(1))
  expect(item.ids).toEqual(full.messages.map((m) => m.id))
  expect(item.fragment).toHaveLength(50)
  expect(item.fragment[0]).toEqual({
    id: 1,
    role: 'client',
    text: 'Не беру, слишком дорого. [контакт]',
  })
  expect(item.fragment[49]).toEqual({ id: 50, role: 'business', text: 'Реплика 50' })
  expect(isRisk({ ...item, decision: { ...decision, evidence: [1, 50] } })).toBe(true)
})

it('исключает чат из 51 сообщения из расчётов, кеша и проверки даже при сужении периода', async () => {
  const item = await inspect(conversation(50), 0, 'B', defaults)
  if (!item) throw new Error()
  await remember(item.key, { ...decision, evidence: [1] })
  const long = conversation(51)
  const skipped = await inspect(long, 0, 'B', defaults)
  if (!skipped) throw new Error()
  expect(skipped).toMatchObject({
    tooLong: true,
    waits: [],
    fragment: [],
    ids: [],
    key: '',
  })
  expect(isRisk(skipped)).toBe(false)
  const filtered = await inspect(long, 0, 'B', { ...defaults, to: '2026-02-02' })
  expect(filtered).toEqual(skipped)
  expect(filtered?.decision).toBeUndefined()
  expect(await inspect(long, 0, 'B', { ...defaults, to: '2026-02-01' })).toBeUndefined()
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
