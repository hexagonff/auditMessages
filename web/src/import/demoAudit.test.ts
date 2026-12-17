import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { decisionSchema, fragmentSchema, supported } from '../../../shared/ai'
import { batches } from '../aiClient'
import { categories, defaults, inspect, isRisk } from '../analysis/audit'
import { commonSenders } from '../analysis/dialog'
import { remember } from '../cache'
import { demoFile, demoResults } from './demoAudit'
import { readSource } from './tables'

async function load() {
  const file = demoFile()
  expect(file.name).toBe('result.json')
  const data = await readSource(file)
  if (Array.isArray(data)) throw new Error('Ожидалась выгрузка Telegram')
  return data
}

it('загружает 20 чатов через общий импорт Telegram без готовых оценок и выбирает общего отправителя', async () => {
  const { dialogs, telegram } = await load()
  expect(telegram).toEqual({ ownerId: 'user2', skippedChats: 0 })
  expect(commonSenders(dialogs, telegram?.ownerId)[0]).toMatchObject({
    name: 'Цветочная',
    indices: dialogs.map((_, i) => i),
  })
  expect(dialogs).toHaveLength(20)
  expect(new Set(dialogs.map((d) => d.messages[0]?.chatId)).size).toBe(20)
  expect(new Set(dialogs.map((d) => d.title)).size).toBe(20)
  const findings = await Promise.all(
    dialogs.map(async (dialog, index) => {
      expect(dialog.skipped).toBe(0)
      const finding = await inspect(dialog, index, 'user2', defaults, true)
      if (!finding) throw new Error(dialog.title)
      expect(finding.key).toBe('')
      expect(finding.decision).toBeUndefined()
      const uploaded = await inspect(dialog, index, 'user2', defaults)
      expect(finding).toEqual({ ...uploaded, key: '' })
      return finding
    }),
  )
  expect(findings.filter(isRisk)).toHaveLength(0)
  const selected = findings.filter((row) => !row.tooLong).reverse()
  expect(selected).toHaveLength(20)
  expect(batches(selected)).toHaveLength(1)
  const decisions = demoResults(selected, dialogs)
  expect(decisions.size).toBe(20)
  const checked = selected.map((row, i) => {
    const decision = decisionSchema.parse(decisions.get(i))
    expect(supported(decision, fragmentSchema.parse(row.fragment))).toBe(true)
    return { ...row, decision }
  })
  expect(checked.filter(isRisk)).toHaveLength(8)
  expect(checked.filter((item) => item.decision.outcome === 'won')).toHaveLength(6)
  expect(categories(checked).map((group) => group.length)).toEqual([2, 2, 2, 1, 1])
})

it('игнорирует сохранённые оценки и не подставляет пример при изменении ролей или текста', async () => {
  const { dialogs } = await load()
  const dialog = dialogs[1]
  if (!dialog) throw new Error()
  const item = await inspect(dialog, 1, 'user2', defaults)
  if (!item) throw new Error()
  const decision = demoResults([item], dialogs).get(0)
  expect(decision?.category).toBe('Доставка')
  await remember(item.key, decision)
  expect((await inspect(dialog, 1, 'user2', defaults))?.cached).toBe(true)
  const fresh = await inspect(dialog, 1, 'user2', defaults, true)
  expect(fresh?.decision).toBeUndefined()
  const inverted = await inspect(dialog, 1, 'client1', defaults, true)
  if (!inverted) throw new Error()
  expect(demoResults([inverted], dialogs).size).toBe(0)
  const message = dialog.messages[0]
  if (!message) throw new Error()
  message.text = 'Другая переписка'
  expect(demoResults([item], dialogs).size).toBe(0)
})
