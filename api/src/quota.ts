import { budget } from '../../shared/ai'

type Counters = { start: number; count: number; mapped: boolean }
type Storage = {
  get(key: string): Promise<Counters | undefined>
  put(key: string, value: Counters): Promise<void>
  setAlarm(time: number): Promise<void>
  deleteAll(): Promise<void>
}
export type Limits = {
  getByName(key: string): { fetch(url: string): Promise<Response> }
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
    const global = path === '/global'
    const now = Date.now()
    const previous = await this.storage.get('usage')
    const duration = global ? 60_000 : 3_600_000
    const usage =
      previous && previous.start + duration > now
        ? previous
        : { start: now, count: 0, mapped: false }
    if (usage.count >= (global ? 10 : budget) || (path === '/normalize' && usage.mapped))
      return new Response(null, { status: 429 })
    usage.count++
    if (path === '/normalize') usage.mapped = true
    // Между чтением и постановкой записи в очередь нет других await (input gates).
    await Promise.all([
      this.storage.put('usage', usage),
      this.storage.setAlarm(usage.start + duration),
    ])
    return new Response(null, { status: 204 })
  }
  async alarm() {
    const usage = await this.storage.get('usage')
    if (usage && usage.start + 3_600_000 > Date.now()) {
      await this.storage.setAlarm(usage.start + 3_600_000)
    } else await this.storage.deleteAll()
  }
}

export async function reserve(limits: Limits, session: string, mode: string) {
  const local = await limits.getByName(session).fetch(`https://quota/${mode}`)
  return local.ok && (await limits.getByName('global').fetch('https://quota/global')).ok
}
