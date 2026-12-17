import { expect, it, vi } from 'vitest'
import { batchSize, budget, fragmentSize } from '../../shared/ai'
import app, { Quota } from './index'

const messages = [
  { id: 1, role: 'client', text: 'Не беру, слишком дорого.' },
  { id: 2, role: 'business', text: 'Хорошо.' },
]
const verdict = {
  outcome: 'lost',
  refusal: 'Не беру',
  evidence: [1],
  category: 'Цена',
  confidence: 0.91,
  intent: 'Заказ',
  reason: 'Дорого',
}
const fields = Array.from({ length: 3 }, () => ({ hint: '', types: ['text', 'text'], distinct: 2 }))
const mapping = { text: 0, sender: 1, time: 2, chat: -1, id: -1 }
function harness() {
  const run = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: JSON.stringify(verdict) } }] })
  const instances = new Map<string, Quota>()
  const LIMITS = {
    getByName(key: string) {
      let instance = instances.get(key)
      if (!instance) {
        const storage = { get: vi.fn(), put: vi.fn(), deleteAll: vi.fn(), setAlarm: vi.fn() }
        storage.put.mockImplementation((_key, value) =>
          storage.get.mockResolvedValue(structuredClone(value)),
        )
        instance = new Quota({ storage })
        instances.set(key, instance)
      }
      const current = instance
      return { fetch: (url: string) => current.fetch(new Request(url)) }
    },
  }
  const session = crypto.randomUUID()
  const send = (content: object = {}, path = 'analyze') =>
    app.request(
      `/api/${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session,
          consent: true,
          ...(path === 'normalize' ? { fields } : 'dialogs' in content ? {} : { messages }),
          ...content,
        }),
      },
      { AI: { run }, LIMITS },
    )
  return { send, run }
}
it('проверяет согласие, размер и схему до списания лимита', async () => {
  const { send, run } = harness()
  expect((await send({ consent: false })).status).toBe(400)
  expect((await send({ messages: [] })).status).toBe(400)
  expect((await send({ archive: 'x'.repeat(13000) }, 'normalize')).status).toBe(413)
  expect((await send({ archive: 'x'.repeat(13000 * batchSize) })).status).toBe(413)
  expect(run).not.toHaveBeenCalled()
  expect(await (await send()).json()).toEqual(verdict)
  expect(run.mock.calls[0]?.[1].messages[1].content).toBe(JSON.stringify({ messages }))
})
it('проверяет пакет до списания квоты и отправляет 10 полных фрагментов одним вызовом', async () => {
  const { send, run } = harness()
  const dialogs = Array.from({ length: 10 }, (_, i) =>
    Array.from({ length: fragmentSize }, (_, j) => ({
      id: j + 1,
      role: j % 2 ? 'business' : 'client',
      text: `Не беру ${i}.`.padEnd(280, 'я'),
    })),
  )
  for (const data of [
    { dialogs: [] },
    { dialogs: [...dialogs, messages] },
    { dialogs, consent: false },
    { dialogs, messages },
    { dialogs: [messages, [{ ...messages[0], role: 'business' }]] },
    { dialogs: [messages, [{ ...messages[0], id: 2 }]] },
  ])
    expect((await send(data)).status).toBe(400)
  expect(run).not.toHaveBeenCalled()
  const results = dialogs
    .map((_, i) => ({
      ...verdict,
      dialogId: i + 1,
      evidence: [i * fragmentSize + 1],
      refusal: `Не беру ${i}`,
    }))
    .reverse()
  run.mockResolvedValue({ response: { results } })
  const res = await send({ dialogs })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ results: results.map((item) => ({ ...item, evidence: [1] })) })
  expect(run).toHaveBeenCalledTimes(1)
  const call = run.mock.calls[0]?.[1]
  expect(call.max_completion_tokens).toBeGreaterThan(512)
  const payload = JSON.parse(call.messages[1].content)
  expect(Object.keys(payload)).toEqual(['dialogs'])
  expect(payload.dialogs).toHaveLength(10)
  expect(payload.dialogs[9]).toMatchObject({ dialogId: 10 })
  expect(payload.dialogs[9].messages[5].id).toBe(60)
  for (let i = 1; i < budget; i++) expect((await send({ dialogs })).status).toBe(200)
  expect((await send({ dialogs })).status).toBe(429)
  expect(run).toHaveBeenCalledTimes(budget)
})

it('при частичном ответе сохраняет только однозначные оценки с опорой на свой чат', async () => {
  const { send, run } = harness()
  const dialogs = Array.from({ length: 6 }, () => messages)
  const results = [
    { ...verdict, dialogId: 3, evidence: [13] },
    { ...verdict, dialogId: 1 },
    { ...verdict, dialogId: 1, category: 'Доставка' },
    { ...verdict, dialogId: 2, evidence: [1] },
    { ...verdict, dialogId: 4, evidence: [19], refusal: 'Чужой текст' },
    { ...verdict, dialogId: 5, evidence: [26] },
    { ...verdict, dialogId: 7, evidence: [37] },
    null,
  ]
  run.mockResolvedValueOnce({ response: { results } })
  expect(await (await send({ dialogs })).json()).toEqual({ results: [{ ...verdict, dialogId: 3 }] })
  run.mockResolvedValueOnce({ response: { results: results.slice(1) } })
  expect((await send({ dialogs })).status).toBe(502)
})
it('отклоняет чужие номера, отсутствие подтверждения клиента и ошибки модели', async () => {
  const { send, run } = harness()
  for (const response of [
    { ...verdict, evidence: [3] },
    { ...verdict, evidence: [2] },
    { ...verdict, refusal: 'Такой фразы нет' },
    'not json',
  ]) {
    run.mockResolvedValueOnce({ response })
    expect((await send()).status).toBe(502)
  }
  run.mockRejectedValueOnce(new Error())
  expect((await send()).status).toBe(503)
  const limited = harness()
  limited.run.mockRejectedValueOnce(Object.assign(new Error(), { status: 429 }))
  expect((await limited.send()).status).toBe(429)
})
it('проверяет поля и разрешает одно распознавание в общем бюджете', async () => {
  const { send, run } = harness()
  run.mockResolvedValueOnce({ response: mapping })
  expect(await (await send({}, 'normalize')).json()).toEqual(mapping)
  expect((await send({}, 'normalize')).status).toBe(429)
  for (let i = 1; i < budget; i++) expect((await send()).status).toBe(200)
  expect((await send()).status).toBe(429)
  expect(run).toHaveBeenCalledTimes(budget)
  const other = harness()
  other.run.mockResolvedValueOnce({ response: { ...mapping, id: 10 } })
  expect((await other.send({}, 'normalize')).status).toBe(502)
})
it('сдерживает серию обращений с новыми идентификаторами', async () => {
  const { send, run } = harness()
  for (let i = 0; i < 11; i++)
    expect((await send({ session: crypto.randomUUID() })).status).toBe(i === 10 ? 429 : 200)
  expect(run).toHaveBeenCalledTimes(10)
})

it('передаёт модели признаки родительского поля и отвергает значения вне образца', async () => {
  const { send, run } = harness()
  const sample = [
    ...fields,
    { hint: 'id', parent: true, pattern: [0, 0], types: ['number', 'number'], distinct: 1 },
  ]
  const invalid = [...fields, { ...sample[3], pattern: [0, 2] }]
  expect((await send({ fields: invalid }, 'normalize')).status).toBe(400)
  expect(run).not.toHaveBeenCalled()
  run.mockResolvedValueOnce({ response: { ...mapping, chat: 3 } })
  expect((await send({ fields: sample }, 'normalize')).status).toBe(200)
  expect(JSON.parse(run.mock.calls[0]?.[1].messages[1].content)).toEqual({ fields: sample })
})
