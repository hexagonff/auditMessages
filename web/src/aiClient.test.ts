import { afterEach, expect, it, vi } from 'vitest'
import { budget, type Fragment, maxAnalysisBytes, type Sample } from '../../shared/ai'
import { batches, Session } from './aiClient'

const fields: Sample = Array.from({ length: 3 }, () => ({
  hint: '',
  types: ['text', 'text'],
  distinct: 2,
}))
const fragment: Fragment = [{ id: 1, role: 'client', text: 'А доставка?' }]
afterEach(() => {
  vi.unstubAllGlobals()
})

it('не отправляет демо-файл в API даже при подтверждении и не списывает запросы', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const session = new Session(true)
  await expect(session.map(fields, true)).rejects.toThrow('демо')
  await expect(session.analyze(fragment, true)).rejects.toThrow('демо')
  await expect(session.analyzeBatch([fragment, fragment], true)).rejects.toThrow('демо')
  expect(fetch).not.toHaveBeenCalled()
  expect(session.remaining).toBe(budget)
})

it('не отправляет данные без согласия и разрешает повторный подбор после сбоя', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const session = new Session()
  await expect(session.map(fields, false)).rejects.toThrow()
  await expect(session.analyze(fragment, false)).rejects.toThrow()
  await expect(session.analyzeBatch([fragment, fragment], false)).rejects.toThrow()
  await expect(session.analyzeBatch(Array(21).fill(fragment), true)).rejects.toThrow()
  const long: Fragment = Array.from({ length: 51 }, (_, i) => ({
    id: i + 1,
    role: 'client',
    text: 'Доставка?',
  }))
  await expect(session.analyze(long, true)).rejects.toThrow()
  await expect(session.analyzeBatch([fragment, long], true)).rejects.toThrow()
  expect(session.remaining).toBe(budget)
  expect(fetch).not.toHaveBeenCalled()
  await expect(session.map(fields, true)).rejects.toThrow('недоступен')
  await expect(session.map(fields, false)).rejects.toThrow('согласие')
  expect(fetch).toHaveBeenCalledTimes(1)
  const mapping = { text: 0, sender: 1, time: 2, chat: -1, id: -1 }
  fetch.mockResolvedValueOnce(Response.json(mapping))
  expect(await session.map(fields, true)).toEqual(mapping)
  expect(session.remaining).toBe(budget - 2)
})

it('подбирает поля заново для текущей таблицы и начинает новую загрузку с полным бюджетом', async () => {
  const mapping = { text: 0, sender: 1, time: 2, chat: -1, id: -1 }
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json({
      ...mapping,
      chat: JSON.parse(String(init.body)).fields.length === 4 ? 3 : -1,
    }),
  )
  vi.stubGlobal('fetch', fetch)
  const first = new Session()
  const other: Sample = [...fields, { hint: 'chat id', types: ['number', 'number'], distinct: 1 }]
  expect(await first.map(fields, true)).toEqual(mapping)
  expect(await first.map(other, true)).toEqual({ ...mapping, chat: 3 })
  for (let i = 2; i < budget; i++) await first.map(fields, true)
  await expect(first.map(fields, true)).rejects.toThrow('Лимит')
  await expect(first.analyze(fragment, true)).rejects.toThrow('Лимит')
  expect(fetch).toHaveBeenCalledTimes(budget)
  const next = new Session()
  expect(next.id).not.toBe(first.id)
  expect(next.remaining).toBe(budget)
  expect(await next.map(fields, true)).toEqual(mapping)
  expect(next.remaining).toBe(budget - 1)
})

const verdict = {
  intent: 'Заказ',
  outcome: 'unknown',
  reason: 'Ожидание',
  evidence: [1],
  category: 'Нет ответа',
  confidence: 1,
}

it('проверяет 30 чатов за 2 запроса, сопоставляет по номерам и обрабатывает остаток', async () => {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (body.messages) return Response.json(verdict)
    return Response.json({
      results: body.dialogs
        .map((_: Fragment, i: number) => ({
          ...verdict,
          dialogId: i + 1,
          reason: `Причина ${i}`,
        }))
        .reverse(),
    })
  })
  vi.stubGlobal('fetch', fetch)
  const session = new Session()
  const groups = batches(Array(30).fill({ fragment }))
  expect(groups.map((group) => group.length)).toEqual([20, 10])
  for (const group of groups) {
    const items = await session.analyzeBatch(
      group.map((row) => row.fragment),
      true,
    )
    expect(items.size).toBe(group.length)
    expect(items.get(0)).toEqual({ ...verdict, reason: 'Причина 0' })
    const last = group.length - 1
    expect(items.get(last)).toEqual({ ...verdict, reason: `Причина ${last}` })
  }
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(session.remaining).toBe(3)
  expect(batches(Array(41).fill({ fragment })).map((group) => group.length)).toEqual([20, 20, 1])
  expect((await session.analyzeBatch([fragment], true)).get(0)).toEqual(verdict)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('распределяет объёмные чаты по байтам без разрыва переписки и учитывает остаток квоты', () => {
  const full: Fragment = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    role: 'client',
    text: 'я'.repeat(280),
  }))
  const rows = Array.from({ length: 7 }, (_, index) => ({ index, fragment: full }))
  const groups = batches(rows)
  expect(groups.map((group) => group.length)).toEqual([3, 3, 1])
  expect(groups.flat()).toEqual(rows)
  expect(batches(rows, 1)).toEqual(groups.slice(0, 1))
  expect(batches(rows, 0)).toEqual([])
  for (const group of groups) {
    const body = {
      session: crypto.randomUUID(),
      consent: true,
      dialogs: group.map((r) => r.fragment),
    }
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(
      maxAnalysisBytes,
    )
  }
})

it('перепроверяет ответы API, не смещает позиции при пропусках и не повторяет запросы', async () => {
  const valid = { ...verdict, dialogId: 2 }
  const invalid = { ...verdict, dialogId: 1, evidence: [2] }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ results: [invalid, valid] }))
    .mockResolvedValueOnce(Response.json({ results: [valid, valid] }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
  vi.stubGlobal('fetch', fetch)
  const session = new Session()
  const dialogs = [fragment, fragment, fragment]
  expect(await session.analyzeBatch(dialogs, true)).toEqual(new Map([[1, verdict]]))
  await expect(session.analyzeBatch(dialogs, true)).rejects.toThrow('проверку')
  await expect(session.analyzeBatch(dialogs, true)).rejects.toThrow('Лимит')
  expect(fetch).toHaveBeenCalledTimes(3)
})
it('ограничивает общий бюджет, не принимает чужие ссылки и обрабатывает отказ API', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ text: 0, sender: 1, time: 2, chat: -1, id: -1 }))
    .mockResolvedValueOnce(
      Response.json({
        intent: 'Заказ',
        outcome: 'unknown',
        reason: 'Ожидание',
        evidence: [2],
        category: 'Нет ответа',
        confidence: 1,
      }),
    )
    .mockResolvedValue(new Response(null, { status: 429 }))
  vi.stubGlobal('fetch', fetch)
  const session = new Session()
  await session.map(fields, true)
  await expect(session.analyze(fragment, true)).rejects.toThrow('проверку')
  for (let i = 2; i <= budget; i++)
    await expect(session.analyze(fragment, true)).rejects.toThrow('Лимит')
  expect(fetch).toHaveBeenCalledTimes(budget)
  expect(session.remaining).toBe(0)
})
