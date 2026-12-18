import { expect, it } from 'vitest'
import type { Decision } from '../../../shared/ai'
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

it('учитывает весь день от полуночи до последней секунды включительно', () => {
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
  expect(inspect(day, 0, 'B', { from: '2026-02-02', to: '2026-02-02' })).toMatchObject({
    ids: ['2', '3'],
    waits: [1440],
  })
})
it('считает время от первой реплики до ответа вместе с ночью и проверяет роли', () => {
  const result = inspect(dialog, 0, 'B', defaults)
  expect(result).toMatchObject({
    waits: [930],
    ids: ['1', '2', '3', '4', '5'],
  })
  expect(inspect(dialog, 0, 'B', { ...defaults, from: '2026-02-03' })).toMatchObject({
    ids: ['3', '4', '5'],
    waits: [],
  })
  expect(inspect(dialog, 0, 'B', { ...defaults, to: '2026-02-01' })).toBeUndefined()
  expect(() => inspect(dialog, 0, 'C', defaults)).toThrow('роли')
  expect(() => inspect(dialog, 0, null, defaults)).toThrow('роли')
})

it('готовит к проверке и обычный диалог с быстрым ответом, и чаты с одной стороной', () => {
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
  expect(inspect(chat, 0, 'B', defaults)).toMatchObject({
    waits: [1],
    fragment: [{ role: 'client' }, { role: 'business' }, { role: 'client' }],
  })
  const single = conversation(1, 'Спасибо!')
  for (const business of ['A', null]) {
    expect(inspect(single, 1, business, defaults)).toMatchObject({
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

it('включает все 50 сообщений по порядку и видит причину отказа в начале чата', () => {
  const full = conversation(50)
  const item = inspect(full, 0, 'B', defaults)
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

it('исключает чат из 51 сообщения из расчётов и проверки даже при сужении периода', () => {
  const long = conversation(51)
  const skipped = inspect(long, 0, 'B', defaults)
  if (!skipped) throw new Error()
  expect(skipped).toMatchObject({
    tooLong: true,
    waits: [],
    fragment: [],
    ids: [],
  })
  expect(isRisk(skipped)).toBe(false)
  const filtered = inspect(long, 0, 'B', { ...defaults, to: '2026-02-02' })
  expect(filtered).toEqual(skipped)
  expect(filtered?.decision).toBeUndefined()
  expect(inspect(long, 0, 'B', { ...defaults, to: '2026-02-01' })).toBeUndefined()
})
it('не записывает молчание, покупку и неопределённые исходы в потери', () => {
  const item = inspect(dialog, 0, 'B', defaults)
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
it('маскирует контакты в копии и отклоняет отсутствующий номер сообщения', () => {
  const input = 'Тест Имя +7 (000) 000-00-00 test@example.org @user https://example.org'
  expect(redact(input, ['Имя'])).not.toMatch(/Имя|example|000|user/)
  const original = structuredClone(dialog)
  const item = inspect(dialog, 0, 'B', defaults)
  if (!item) throw new Error()
  expect(dialog).toEqual(original)
  expect(isRisk({ ...item, decision: { ...decision, evidence: [4, 6] } })).toBe(false)
})
