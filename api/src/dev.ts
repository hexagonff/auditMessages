import type { AiBinding } from './ai'
import { type Counters, consume, type Limits } from './quota.ts'

// Только для сервера разработки Vite. Этот модуль не импортируется Worker или браузером.
export function devBindings(account?: string, token?: string) {
  if (!account || !/^[a-f\d]{32}$/i.test(account) || !token) return {}
  const usage = new Map<string, Counters>()
  const LIMITS: Limits = {
    getByName(key) {
      return {
        async fetch(url) {
          const now = Date.now()
          for (const [id, value] of usage) if (value.expires <= now) usage.delete(id)
          if (usage.size >= 2000 && !usage.has(key)) return new Response(null, { status: 429 })
          const next = consume(usage.get(key), new URL(url).pathname, now)
          if (!next) return new Response(null, { status: 429 })
          usage.set(key, next)
          return new Response(null, { status: 204 })
        },
      }
    },
  }
  const AI: AiBinding = {
    async run(model, body) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(Number(body.max_completion_tokens) > 512 ? 88000 : 28000),
        },
      )
      if (!response.ok)
        throw Object.assign(new Error('ИИ недоступен.'), { status: response.status })
      const result = (await response.json()) as { success?: boolean; result?: unknown }
      if (!result.success) throw new Error('Ошибка ИИ.')
      return result.result
    },
  }
  return { AI, LIMITS }
}
