import { expect, it } from 'vitest'
import { decisionSchema, fragmentSchema, supported } from '../../../shared/ai'
import { categories, defaults, inspect, isRisk } from '../analysis/audit'
import { demoDecision, demoSource } from './demoAudit'

it('показывает 20 разных переписок с проверяемыми оценками и разными исходами', async () => {
  const { dialogs } = demoSource()
  expect(dialogs).toHaveLength(20)
  expect(new Set(dialogs.map((d) => d.messages[0]?.chatId)).size).toBe(20)
  expect(new Set(dialogs.map((d) => d.title)).size).toBe(20)
  const findings = await Promise.all(
    dialogs.map(async (dialog, index) => {
      expect(dialog.skipped).toBe(0)
      const finding = await inspect(dialog, index, 'user2', defaults, true)
      if (!finding) throw new Error(dialog.title)
      expect(finding.key).toBe('')
      expect(finding.ids).toEqual(dialog.messages.map((m) => m.id))
      const decision = decisionSchema.parse(demoDecision(index))
      expect(supported(decision, fragmentSchema.parse(finding.fragment))).toBe(true)
      return { ...finding, decision }
    }),
  )
  expect(findings.filter(isRisk)).toHaveLength(8)
  expect(findings.filter((f) => f.decision.outcome === 'won')).toHaveLength(6)
  expect(findings.filter((f) => f.decision.outcome === 'unknown')).toHaveLength(6)
  expect(findings.filter((f) => f.pending)).toHaveLength(5)
  expect(findings.some((f) => f.waits.some((wait) => wait >= 60))).toBe(true)
  expect(categories(findings).map((group) => group.length)).toEqual([2, 2, 2, 1, 1])
})
