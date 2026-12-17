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

it('загружает 30 чатов Telegram без готовых оценок и группирует подтверждённые отказы по трём причинам', async () => {
  const { dialogs, telegram } = await load()
  expect(telegram).toEqual({ ownerId: 'user2', skippedChats: 0 })
  expect(commonSenders(dialogs, telegram?.ownerId)[0]).toMatchObject({
    name: 'Цветочная',
    indices: dialogs.map((_, i) => i),
  })
  expect(dialogs).toHaveLength(30)
  expect(new Set(dialogs.map((d) => d.messages[0]?.chatId)).size).toBe(30)
  expect(new Set(dialogs.map((d) => d.title)).size).toBe(30)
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
  const plan = batches(selected)
  expect(plan.map((batch) => batch.length)).toEqual([20, 10])
  const checked = plan.flatMap((batch) => {
    const decisions = demoResults(batch, dialogs)
    expect(decisions.size).toBe(batch.length)
    return batch.map((row, i) => {
      const decision = decisionSchema.parse(decisions.get(i))
      expect(supported(decision, fragmentSchema.parse(row.fragment))).toBe(true)
      return { ...row, decision }
    })
  })
  expect(checked.filter(isRisk)).toHaveLength(20)
  expect(checked.filter((item) => item.decision.outcome === 'won')).toHaveLength(6)
  expect(checked.filter((item) => item.decision.outcome === 'unknown')).toHaveLength(4)
  const groups = categories(checked)
  expect(groups.map((group) => [group[0]?.decision?.category, group.length])).toEqual([
    ['Нет вечерней доставки', 15],
    ['Цена', 3],
    ['Нет нужных цветов', 2],
  ])
  for (const row of groups[0] ?? []) {
    const evidence = row.fragment.filter((message) => row.decision?.evidence.includes(message.id))
    expect(evidence.some((m) => m.role === 'client' && /вечер|18:|19:|20:|21:/i.test(m.text))).toBe(
      true,
    )
    expect(evidence.some((m) => m.role === 'business' && /вечер|17|пяти/i.test(m.text))).toBe(true)
  }
})

it('игнорирует сохранённые оценки и не подставляет пример при изменении ролей или текста', async () => {
  const { dialogs } = await load()
  const dialog = dialogs[1]
  if (!dialog) throw new Error()
  const item = await inspect(dialog, 1, 'user2', defaults)
  if (!item) throw new Error()
  const decision = demoResults([item], dialogs).get(0)
  expect(decision?.category).toBe('Нет вечерней доставки')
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
