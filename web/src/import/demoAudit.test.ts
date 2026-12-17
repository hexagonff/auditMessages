import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { budget, fragmentSchema } from '../../../shared/ai'
import { batches, Session } from '../aiClient'
import { defaults, inspect } from '../analysis/audit'
import { commonSenders } from '../analysis/dialog'
import { clearCache, remember } from '../cache'
import { demoFile } from './demoAudit'
import { readSource } from './tables'

afterEach(async () => {
  vi.unstubAllGlobals()
  await clearCache()
})

async function load(file = demoFile()) {
  const data = await readSource(file)
  if (Array.isArray(data)) throw new Error('Ожидалась выгрузка Telegram')
  return data
}

it('открывает 30 синтетических чатов как обычную выгрузку Telegram без готовых оценок', async () => {
  const file = demoFile()
  expect(file.name).toBe('result.json')
  expect(await file.text()).not.toMatch(/"(outcome|confidence|reason|category|refusal|evidence)":/)
  const { dialogs, telegram } = await load(file)
  expect(telegram).toEqual({ ownerId: 'user2', skippedChats: 0 })
  expect(commonSenders(dialogs, telegram?.ownerId)[0]).toMatchObject({
    name: 'Цветочная',
    indices: dialogs.map((_, i) => i),
  })
  expect(dialogs).toHaveLength(30)
  expect(new Set(dialogs.map((d) => d.messages[0]?.chatId)).size).toBe(30)
  expect(new Set(dialogs.map((d) => d.title)).size).toBe(30)
  expect(dialogs.flatMap((d) => d.messages)).toHaveLength(129)
  expect(
    dialogs.filter((d) =>
      d.messages.some((m) => m.senderId !== 'user2' && /вечер|18:|19:|20:|21:/i.test(m.text)),
    ),
  ).toHaveLength(15)
})

it('готовит два запроса и после согласия использует только проверенные ответы API', async () => {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const { dialogs } = JSON.parse(String(init.body))
    return Response.json({
      results: [
        {
          dialogId: dialogs.length,
          outcome: 'unknown',
          intent: 'Заказ',
          category: 'Неясно',
          reason: 'Результат из API',
          evidence: [1],
          confidence: 0.9,
        },
      ],
    })
  })
  vi.stubGlobal('fetch', fetch)
  const { dialogs } = await load()
  const findings = await Promise.all(
    dialogs.map(async (dialog, index) => {
      const row = await inspect(dialog, index, 'user2', defaults)
      if (!row) throw new Error(dialog.title)
      expect(row.decision).toBeUndefined()
      expect(row.key).not.toBe('')
      expect(fragmentSchema.parse(row.fragment)).toHaveLength(dialog.messages.length)
      return row
    }),
  )
  const plan = batches(findings)
  expect(plan.map((batch) => batch.length)).toEqual([20, 10])
  const session = new Session()
  for (const [i, batch] of plan.entries()) {
    const fragments = batch.map((row) => row.fragment)
    await expect(session.analyzeBatch(fragments, false)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(i)
    const decisions = await session.analyzeBatch(fragments, true)
    expect(decisions.size).toBe(1)
    expect(decisions.get(batch.length - 1)?.reason).toBe('Результат из API')
    const request = fetch.mock.calls[i]
    expect(request?.[0]).toBe('/api/analyze')
    expect(JSON.parse(String(request?.[1].body))).toEqual({
      session: session.id,
      consent: true,
      dialogs: fragments,
    })
  }
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(session.remaining).toBe(budget - 2)
})

it('переиспользует оценку между демо и ручной загрузкой только при совпадении текста и ролей', async () => {
  const file = demoFile()
  const uploaded = new File([await file.arrayBuffer()], 'upload.json', { type: file.type })
  const dialog = (await load(file)).dialogs[1]
  const copy = (await load(uploaded)).dialogs[1]
  if (!dialog || !copy) throw new Error()
  const item = await inspect(dialog, 1, 'user2', defaults)
  if (!item) throw new Error()
  const decision = {
    outcome: 'unknown',
    category: 'Неясно',
    intent: 'Заказ',
    reason: 'Сохранённая оценка',
    evidence: [1],
    confidence: 0.8,
  }
  await remember(item.key, decision)
  expect(await inspect(copy, 1, 'user2', defaults)).toMatchObject({ cached: true, decision })
  expect((await inspect(copy, 1, 'client1', defaults))?.decision).toBeUndefined()
  copy.messages.pop()
  expect((await inspect(copy, 1, 'user2', defaults))?.decision).toBeUndefined()
})
