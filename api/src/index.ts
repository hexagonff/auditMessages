import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import {
  analyzeRequest,
  batchRequest,
  mappingSchema,
  maxAnalysisBytes,
  modelDecisionSchema,
  normalizeRequest,
  supported,
  validColumns,
  verifiedResults,
} from '../../shared/ai'
import { type AiBinding, infer } from './ai'
import { type Limits, reserve } from './quota'

export { Quota } from './quota'

const app = new Hono<{ Bindings: { AI?: AiBinding; LIMITS?: Limits } }>()
const health = z.object({ status: z.literal('ok') }).parse({ status: 'ok' })
const errorSchema = z.object({ error: z.string().min(1) })

app.get('/api/health', (c) => c.json(health))

const error = (message: string) => errorSchema.parse({ error: message })
const analysis = z.union([batchRequest, analyzeRequest])
app.onError((cause, c) => {
  if ('status' in cause && cause.status === 429) return c.json(error('Лимит ИИ исчерпан.'), 429)
  return c.json(error('ИИ недоступен.'), 503)
})
app.on(
  'POST',
  ['/api/normalize', '/api/analyze'],
  async (c, next) => {
    if (!c.env?.AI || !c.env.LIMITS) return c.json(error('ИИ пока не подключён.'), 501)
    if (c.req.header('content-type')?.split(';')[0] !== 'application/json')
      return c.json(error('Ожидается JSON.'), 415)
    c.header('Cache-Control', 'no-store')
    await next()
  },
  (c, next) =>
    bodyLimit({
      maxSize: c.req.path === '/api/analyze' ? maxAnalysisBytes : 12 * 1024,
      onError: (c) => c.json(error('Слишком большой запрос.'), 413),
    })(c, next),
  async (c) => {
    const normalize = c.req.path === '/api/normalize'
    const body = await c.req.json().catch(() => null)
    const result = (normalize ? normalizeRequest : analysis).safeParse(body)
    if (!result.success) return c.json(error('Проверьте данные и согласие.'), 400)
    const { AI, LIMITS } = c.env
    if (!AI || !LIMITS) return c.json(error('ИИ пока не подключён.'), 501)
    const data = result.data
    if (!(await reserve(LIMITS, data.session, normalize ? 'normalize' : 'analyze')))
      return c.json(error('Лимит ИИ исчерпан.'), 429)
    if ('fields' in data) {
      const output = mappingSchema.safeParse(await infer(AI, { fields: data.fields }))
      if (output.success && validColumns(output.data, data.fields.length))
        return c.json(output.data)
    } else if ('dialogs' in data) {
      const raw = await infer(AI, { dialogs: data.dialogs })
      const results = verifiedResults(raw, data.dialogs, 'model')
      if (results.length) return c.json({ results })
    } else {
      const output = modelDecisionSchema.safeParse(await infer(AI, { messages: data.messages }))
      if (output.success && supported(output.data, data.messages)) return c.json(output.data)
    }
    return c.json(error('Не удалось проверить результат ИИ.'), 502)
  },
)

app.notFound((c) => c.json(errorSchema.parse({ error: 'Маршрут не найден.' }), 404))

export default app
