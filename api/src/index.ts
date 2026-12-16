import { Hono } from 'hono'
import { z } from 'zod'

const app = new Hono()
const health = z.object({ status: z.literal('ok') }).parse({ status: 'ok' })
const errorSchema = z.object({ error: z.string().min(1) })

app.get('/api/health', (c) => c.json(health))

app.on('POST', ['/api/normalize', '/api/analyze'], (c) =>
  c.json(errorSchema.parse({ error: 'ИИ пока не подключён.' }), 501),
)

app.notFound((c) => c.json(errorSchema.parse({ error: 'Маршрут не найден.' }), 404))

export default app
