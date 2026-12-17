import { afterEach, expect, it, vi } from 'vitest'
import { budget, type Fragment, type Sample } from '../../shared/ai'
import { Session } from './aiClient'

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
  expect(fetch).not.toHaveBeenCalled()
  await expect(session.map(fields, true)).rejects.toThrow('недоступен')
  await expect(session.map(fields, true)).rejects.toThrow('Лимит')
  expect(fetch).toHaveBeenCalledTimes(1)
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
