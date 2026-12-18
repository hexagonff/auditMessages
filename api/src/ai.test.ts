import { expect, it, vi } from 'vitest'
import { budget, fragmentSize, maxAnalysisBytes } from '../../shared/ai'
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
  expect((await send({ archive: 'x'.repeat(maxAnalysisBytes) })).status).toBe(413)
  expect(run).not.toHaveBeenCalled()
  expect(await (await send()).json()).toEqual(verdict)
  expect(run.mock.calls[0]?.[1].messages[1].content).toBe(JSON.stringify({ messages }))
})
it('задаёт одинаковые границы категорий для одного чата и пакета только при анализе', async () => {
  const { send, run } = harness()
  await send()
  run.mockResolvedValueOnce({ response: { results: [{ ...verdict, dialogId: 1 }] } })
  await send({ dialogs: [messages, messages] })
  run.mockResolvedValueOnce({ response: mapping })
  await send({}, 'normalize')
  const [single, batch, columns] = run.mock.calls.map(([, body]) => body.messages[0])
  for (const prompt of [single, batch]) {
    expect(prompt.role).toBe('system')
    expect(prompt.content).toContain('«Нет вечерней доставки»')
    expect(prompt.content).toContain('«Дорогая доставка»')
    expect(prompt.content).toContain('«Неудобные часы работы магазина»')
    expect(prompt.content).toContain('"outcome":"lost","refusal":"точная цитата отказа клиента"')
    expect(prompt.content).not.toContain(messages[0]?.text)
  }
  expect(batch.content).toContain('Никогда не переноси факты')
  expect(columns.content).not.toContain('category')
})
it('дополняет пустую категорию только для покупки и неизвестного исхода, проверяя доказательства', async () => {
  const { send, run } = harness()
  const chat = [
    { id: 1, role: 'client', text: 'Заказ оплатил.' },
    { id: 2, role: 'business', text: 'Оплату получили.' },
  ]
  const won = { ...verdict, outcome: 'won', category: '', reason: 'Оплата прошла', refusal: '' }
  run.mockResolvedValueOnce({ response: won })
  expect(await (await send({ messages: chat })).json()).toEqual({ ...won, category: 'Неясно' })
  const unknown = { ...won, outcome: 'unknown', reason: 'Нет ответа', category: null }
  const dialogs = [
    chat,
    [{ id: 1, role: 'client', text: 'Есть доставка?' }],
    messages,
    messages,
    chat,
  ]
  run.mockResolvedValueOnce({
    response: {
      results: [
        { ...won, dialogId: 1 },
        { ...unknown, dialogId: 2, evidence: [fragmentSize + 1] },
        { ...verdict, dialogId: 3, refusal: '', evidence: [2 * fragmentSize + 1] },
        { ...verdict, dialogId: 4, category: '', evidence: [3 * fragmentSize + 1] },
        { ...won, dialogId: 5, evidence: [1] },
      ],
    },
  })
  expect(await (await send({ dialogs })).json()).toEqual({
    results: [
      { ...won, dialogId: 1, category: 'Неясно' },
      { ...unknown, dialogId: 2, category: 'Неясно' },
    ],
  })
})
it('принимает 50 сообщений и отклоняет 51 до вызова модели для одного чата и пакета', async () => {
  const { send, run } = harness()
  const full = Array.from({ length: 50 }, (_, i) => ({ ...messages[0], id: i + 1 }))
  const long = [...full, { ...messages[0], id: 51 }]
  expect((await send({ messages: long })).status).toBe(400)
  expect((await send({ dialogs: [messages, long] })).status).toBe(400)
  expect(run).not.toHaveBeenCalled()
  run.mockResolvedValueOnce({ response: { ...verdict, evidence: [50] } })
  expect(await (await send({ messages: full })).json()).toEqual({ ...verdict, evidence: [50] })
  expect(JSON.parse(run.mock.calls[0]?.[1].messages[1].content)).toEqual({ messages: full })
})
it('передаёт чаты только с репликами бизнеса, но требует подтверждение клиента для отказа', async () => {
  const { send, run } = harness()
  const onlyBusiness = [{ id: 1, role: 'business', text: 'Заказ готов.' }]
  const unknown = { ...verdict, outcome: 'unknown', refusal: '', reason: 'Исход неизвестен' }
  run.mockResolvedValueOnce({ response: unknown })
  expect(await (await send({ messages: onlyBusiness })).json()).toEqual(unknown)
  expect((await send({ messages: onlyBusiness })).status).toBe(502)
  const results = [
    { ...unknown, dialogId: 1 },
    { ...verdict, dialogId: 2, evidence: [fragmentSize + 1] },
  ]
  run.mockResolvedValueOnce({ response: { results } })
  expect(await (await send({ dialogs: [onlyBusiness, messages] })).json()).toEqual({
    results: [
      { ...unknown, dialogId: 1 },
      { ...verdict, dialogId: 2 },
    ],
  })
})
it('проверяет пакет до списания квоты и отправляет 20 чатов по 50 реплик одним вызовом', async () => {
  const { send, run } = harness()
  const dialogs = Array.from({ length: 20 }, (_, i) =>
    Array.from({ length: 50 }, (_, j) => ({
      id: j + 1,
      role: j % 2 ? 'business' : 'client',
      text: `Не беру ${i}.`,
    })),
  )
  for (const data of [
    { dialogs: [] },
    { dialogs: [...dialogs, messages] },
    { dialogs, consent: false },
    { dialogs, messages },
    { dialogs: [messages, [{ ...messages[0], role: 'other' }]] },
    { dialogs: [messages, [{ ...messages[0], id: 2 }]] },
  ])
    expect((await send(data)).status).toBe(400)
  expect(run).not.toHaveBeenCalled()
  const results = dialogs
    .map((_, i) => ({
      ...verdict,
      dialogId: i + 1,
      evidence: [i * fragmentSize + 1, (i + 1) * fragmentSize],
      refusal: `Не беру ${i}`,
    }))
    .reverse()
  run.mockResolvedValue({ response: { results } })
  const res = await send({ dialogs })
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({
    results: results.map((item) => ({ ...item, evidence: [1, 50] })),
  })
  expect(run).toHaveBeenCalledTimes(1)
  const call = run.mock.calls[0]?.[1]
  expect(call.max_completion_tokens).toBe(512 * 20)
  const payload = JSON.parse(call.messages[1].content)
  expect(Object.keys(payload)).toEqual(['dialogs'])
  expect(payload.dialogs).toHaveLength(20)
  expect(payload.dialogs[19]).toMatchObject({ dialogId: 20 })
  expect(payload.dialogs[19].messages[49].id).toBe(1000)
  for (let i = 1; i < budget; i++) expect((await send({ dialogs })).status).toBe(200)
  expect((await send({ dialogs })).status).toBe(429)
  expect(run).toHaveBeenCalledTimes(budget)
})

it('при частичном ответе сохраняет только однозначные оценки с опорой на свой чат', async () => {
  const { send, run } = harness()
  const dialogs = Array.from({ length: 6 }, () => messages)
  const results = [
    { ...verdict, dialogId: 3, evidence: [2 * fragmentSize + 1] },
    { ...verdict, dialogId: 1 },
    { ...verdict, dialogId: 1, category: 'Доставка' },
    { ...verdict, dialogId: 2, evidence: [1] },
    { ...verdict, dialogId: 4, evidence: [3 * fragmentSize + 1], refusal: 'Чужой текст' },
    { ...verdict, dialogId: 5, evidence: [4 * fragmentSize + 2] },
    { ...verdict, dialogId: 7, evidence: [6 * fragmentSize + 1] },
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
it('проверяет согласие на каждый подбор полей и учитывает повторы в общем бюджете', async () => {
  const { send, run } = harness()
  run.mockResolvedValueOnce({ response: mapping })
  expect(await (await send({}, 'normalize')).json()).toEqual(mapping)
  expect((await send({ consent: false }, 'normalize')).status).toBe(400)
  const updated = { ...mapping, sender: 0, text: 1 }
  run.mockResolvedValueOnce({ response: updated })
  expect(await (await send({}, 'normalize')).json()).toEqual(updated)
  for (let i = 2; i < budget; i++) expect((await send()).status).toBe(200)
  expect((await send({}, 'normalize')).status).toBe(429)
  expect((await send()).status).toBe(429)
  expect(run).toHaveBeenCalledTimes(budget)
  const other = harness()
  other.run.mockResolvedValueOnce({ response: { ...mapping, id: 10 } })
  expect((await other.send({}, 'normalize')).status).toBe(502)
  other.run.mockResolvedValueOnce({ response: mapping })
  expect(await (await other.send({}, 'normalize')).json()).toEqual(mapping)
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
