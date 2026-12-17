import {
  analyzeRequest,
  batchRequest,
  batchSize,
  budget,
  type Decision,
  decisionSchema,
  type Fragment,
  mappingSchema,
  maxAnalysisBytes,
  normalizeRequest,
  type Sample,
  supported,
  validColumns,
  verifiedResults,
} from '../../shared/ai'

const invalid = 'Ответ ИИ не прошёл проверку.'
const quota = 'Лимит ИИ исчерпан.'

export function batches<T extends { fragment: Fragment }>(rows: T[], remaining = budget) {
  const groups: T[][] = []
  const encoder = new TextEncoder()
  // Запас на JSON-обёртку с согласием, UUID сессии и ключом dialogs или messages.
  const capacity = maxAnalysisBytes - 128
  let bytes = 0
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row.fragment)).byteLength + 1
    let group = groups.at(-1)
    if (!group || group.length === batchSize || bytes + size > capacity) {
      if (groups.length >= remaining) break
      group = []
      groups.push(group)
      bytes = 0
    }
    group.push(row)
    bytes += size
  }
  return groups
}

export class Session {
  constructor(readonly demo = false) {}

  readonly id = crypto.randomUUID?.() ?? ''
  remaining = budget
  private active?: AbortController
  cancel() {
    this.active?.abort()
  }

  private async send(route: 'normalize' | 'analyze', body: unknown, timeout = 30000) {
    if (this.demo) throw new Error('В демо-файле отправка данных отключена.')
    if (!this.remaining) throw new Error(quota)
    if (this.active) throw new Error('Дождитесь завершения запроса.')
    this.remaining--
    const controller = new AbortController()
    this.active = controller
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetch(`/api/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
      })
      if (response.status === 429) throw new Error(quota)
      if (response.status === 502) throw new Error(invalid)
      if (!response.ok) throw new Error('ИИ недоступен. Можно продолжить локально.')
      return await response.json()
    } catch (error) {
      if (controller.signal.aborted)
        throw new Error('Запрос остановлен или истекло время ожидания.')
      if (error instanceof TypeError || error instanceof SyntaxError)
        throw new Error('Нет связи с ИИ.')
      throw error
    } finally {
      clearTimeout(timer)
      this.active = undefined
    }
  }
  async map(fields: Sample, consent: boolean) {
    if (!this.id) throw new Error('Для работы с ИИ откройте приложение по HTTPS или на localhost.')
    const input = normalizeRequest.safeParse({ consent, session: this.id, fields })
    if (!input.success) throw new Error('Проверьте согласие и образец.')
    const result = mappingSchema.safeParse(await this.send('normalize', input.data))
    if (!result.success || !validColumns(result.data, fields.length)) throw new Error(invalid)
    return result.data
  }
  async analyze(messages: Fragment, consent: boolean) {
    if (!this.id) throw new Error('Для работы с ИИ откройте приложение по HTTPS или на localhost.')
    const input = analyzeRequest.safeParse({ consent, session: this.id, messages })
    if (!input.success) throw new Error('Проверьте согласие и фрагмент.')
    const result = decisionSchema.safeParse(await this.send('analyze', input.data))
    if (!result.success || !supported(result.data, messages)) throw new Error(invalid)
    return result.data
  }

  async analyzeBatch(dialogs: Fragment[], consent: boolean) {
    if (!this.id) throw new Error('Для работы с ИИ откройте приложение по HTTPS или на localhost.')
    const input = batchRequest.safeParse({ consent, session: this.id, dialogs })
    if (!input.success) throw new Error('Проверьте согласие и фрагменты.')
    const results = new Map<number, Decision>()
    if (dialogs.length === 1 && dialogs[0]) {
      results.set(0, await this.analyze(dialogs[0], consent))
      return results
    }
    const response = await this.send('analyze', input.data, 90000)
    for (const { dialogId, ...decision } of verifiedResults(response, input.data.dialogs, 'api'))
      results.set(dialogId - 1, decision)
    if (!results.size) throw new Error(invalid)
    return results
  }
}
