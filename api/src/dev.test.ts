import { afterEach, expect, it, vi } from 'vitest'
import { budget } from '../../shared/ai'
import { devBindings } from './dev'
import app from './index'

afterEach(() => vi.unstubAllGlobals())

it('локальный адаптер работает только с настройками и передаёт модели лишь структуру', async () => {
  const mapping = { text: 0, sender: 1, time: 2, chat: -1, id: -1 }
  const mock = vi.fn().mockImplementation(() =>
    Response.json({
      success: true,
      result: { choices: [{ message: { content: JSON.stringify(mapping) } }] },
    }),
  )
  vi.stubGlobal('fetch', mock)
  const fields = Array.from({ length: 3 }, () => ({
    hint: '',
    types: ['text', 'text'],
    distinct: 2,
  }))
  const body = JSON.stringify({ fields, consent: true, session: crypto.randomUUID() })
  const request = (env: ReturnType<typeof devBindings>) =>
    app.request(
      '/api/normalize',
      { method: 'POST', body, headers: { 'Content-Type': 'application/json' } },
      env,
    )
  expect((await request(devBindings())).status).toBe(501)
  const enabled = devBindings('0'.repeat(32), 'mock')
  for (let i = 0; i < budget; i++) expect(await (await request(enabled)).json()).toEqual(mapping)
  expect((await request(enabled)).status).toBe(429)
  expect(mock).toHaveBeenCalledTimes(budget)
  expect(JSON.parse(mock.mock.calls[0]?.[1].body).messages[1].content).toEqual(
    JSON.stringify({ fields }),
  )
})
