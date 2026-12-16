import { describe, expect, it } from 'vitest'
import app from './index'

describe('API', () => {
  it('отвечает на проверку доступности без подключения к ИИ', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it.each(['/api/normalize', '/api/analyze'])('не читает тело POST %s', async (path) => {
    const request = new Request(`https://example.test${path}`, {
      method: 'POST',
      body: 'тестовый фрагмент',
    })
    const response = await app.request(request)
    expect(request.bodyUsed).toBe(false)
    expect(response.status).toBe(501)
    expect(await response.json()).toEqual({ error: 'ИИ пока не подключён.' })
  })

  it('возвращает JSON для неизвестного маршрута', async () => {
    const response = await app.request('/api/unknown')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Маршрут не найден.' })
  })
})
