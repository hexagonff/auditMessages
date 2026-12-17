import { budget } from '../../shared/ai.ts'

export type Counters = { expires: number; count: number; mapped: boolean }
type Storage = {
  get(key: string): Promise<Counters | undefined>
  put(key: string, value: Counters): Promise<void>
  setAlarm(time: number): Promise<void>
  deleteAll(): Promise<void>
}
export type Limits = {
  getByName(key: string): { fetch(url: string): Promise<Response> }
}

export function consume(
  previous: Counters | undefined,
  path: string,
  now = Date.now(),
): Counters | undefined {
  const global = path === '/global'
  const usage =
    previous && previous.expires > now
      ? previous
      : { expires: now + (global ? 60000 : 3600000), count: 0, mapped: false }
  if (usage.count >= (global ? 10 : budget) || (path === '/normalize' && usage.mapped)) return
  return { ...usage, count: usage.count + 1, mapped: usage.mapped || path === '/normalize' }
}

// Один объект на случайный идентификатор сессии, ещё один на общий лимит.
// В хранилище попадают только счётчики. Запрос резервируется до вызова модели.
export class Quota {
  private storage: Storage
  constructor(state: { storage: Storage }) {
    this.storage = state.storage
  }
  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    const usage = consume(await this.storage.get('usage'), path)
    if (!usage) return new Response(null, { status: 429 })
    // Между чтением и постановкой записи в очередь нет других await (input gates).
    await Promise.all([this.storage.put('usage', usage), this.storage.setAlarm(usage.expires)])
    return new Response(null, { status: 204 })
  }
  async alarm() {
    const usage = await this.storage.get('usage')
    if (usage && usage.expires > Date.now()) {
      await this.storage.setAlarm(usage.expires)
    } else await this.storage.deleteAll()
  }
}

export async function reserve(limits: Limits, session: string, mode: string) {
  const local = await limits.getByName(session).fetch(`https://quota/${mode}`)
  return local.ok && (await limits.getByName('global').fetch('https://quota/global')).ok
}
