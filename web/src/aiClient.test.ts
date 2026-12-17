import { afterEach, expect, it, vi } from 'vitest'
import { budget, type Fragment, type Sample } from '../../shared/ai'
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

it('не делает запросов без согласия и не повторяет распознавание после сбоя', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const session = new Session()
  await expect(session.map(fields, false)).rejects.toThrow()
  await expect(session.analyze(fragment, false)).rejects.toThrow()
  await expect(session.analyzeBatch([fragment, fragment], false)).rejects.toThrow()
  await expect(session.analyzeBatch(Array(11).fill(fragment), true)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  await expect(session.map(fields, true)).rejects.toThrow('недоступен')
  await expect(session.map(fields, true)).rejects.toThrow('Лимит')
  expect(fetch).toHaveBeenCalledTimes(1)
})

const verdict = {
  intent: 'Заказ',
  outcome: 'unknown',
  reason: 'Ожидание',
  evidence: [1],
  category: 'Нет ответа',
  confidence: 1,
}

it('проверяет 30 чатов за 3 запроса, сопоставляет по номерам и обрабатывает остаток', async () => {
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
  const groups = batches(Array<Fragment>(30).fill(fragment))
  expect(groups.map((group) => group.length)).toEqual([10, 10, 10])
  for (const group of groups) {
    const items = await session.analyzeBatch(group, true)
    expect(items.size).toBe(10)
    expect(items.get(0)).toEqual({ ...verdict, reason: 'Причина 0' })
    expect(items.get(9)).toEqual({ ...verdict, reason: 'Причина 9' })
  }
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(session.remaining).toBe(2)
  expect(batches(Array(23)).map((group) => group.length)).toEqual([10, 10, 3])
  expect((await session.analyzeBatch([fragment], true)).get(0)).toEqual(verdict)
  expect(fetch).toHaveBeenCalledTimes(4)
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
