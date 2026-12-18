import { z } from 'zod'

export const model = '@cf/zai-org/glm-4.7-flash'
export const mappingVersion = `${model}:v3`
export const budget = 5
export const batchSize = 20
export const fragmentSize = 50
export const messageLength = 280
// Оставляем место в контексте модели для инструкций, нумерации реплик и ответа.
export const maxAnalysisBytes = 110 * 1024
export const maxFields = 128

const column = z.int().min(0).lt(maxFields)
const optionalColumn = column.or(z.literal(-1))
export const mappingSchema = z
  .strictObject({
    text: column,
    sender: column,
    time: column,
    chat: optionalColumn,
    id: optionalColumn,
  })
  .refine((mapping) => {
    const values = Object.values(mapping).filter((value) => value !== -1)
    return values.length === new Set(values).size
  })

export type Mapping = z.infer<typeof mappingSchema>
export function validColumns(mapping: Mapping, length: number) {
  return Object.values(mapping).every((i) => i < length)
}

const fieldSchema = z
  .strictObject({
    hint: z
      .string()
      .max(48)
      .regex(/^[\p{L} ]*$/u),
    types: z
      .array(z.enum(['empty', 'date', 'number', 'text', 'short', 'role', 'unix']))
      .min(2)
      .max(5),
    distinct: z.int().min(0).max(5),
    parent: z.boolean().optional(),
    pattern: z.array(z.int().min(0).max(4)).min(2).max(5).optional(),
  })
  .refine(
    ({ pattern, types }) =>
      !pattern ||
      (pattern.length === types.length &&
        pattern.every((first, i) => first <= i && pattern[first] === first)),
  )
export const sampleSchema = z.array(fieldSchema).min(3).max(32)
export type Sample = z.infer<typeof sampleSchema>
const snippet = z.strictObject({
  id: z.int().min(1).max(fragmentSize),
  role: z.enum(['client', 'business']),
  text: z.string().trim().min(1).max(messageLength),
})
export const fragmentSchema = z
  .array(snippet)
  .min(1)
  .max(fragmentSize)
  .refine((rows) => rows.every((row, i) => row.id === i + 1))
export type Fragment = z.infer<typeof fragmentSchema>
export const decisionSchema = z.strictObject({
  intent: z.string().trim().min(1).max(120),
  outcome: z.enum(['lost', 'won', 'unknown']),
  category: z.string().trim().min(1).max(48),
  reason: z.string().trim().min(1).max(180),
  confidence: z.number().min(0).max(1),
  evidence: z.array(snippet.shape.id).min(1).max(fragmentSize),
  refusal: z.string().trim().max(160).optional(),
})
export type Decision = z.infer<typeof decisionSchema>

// У покупки и неопределённого исхода нет причины отказа. Остальные поля проверяем как обычно.
function fillCategory(value: unknown) {
  if (!value || typeof value !== 'object' || !('outcome' in value)) return value
  if (value.outcome !== 'won' && value.outcome !== 'unknown') return value
  const category = 'category' in value ? value.category : undefined
  if (category == null || (typeof category === 'string' && !category.trim()))
    return { ...value, category: 'Неясно' }
  return value
}
export const modelDecisionSchema = z.preprocess(fillCategory, decisionSchema)

export function supported(decision: Decision, rows: Fragment) {
  if (!decision.evidence.every((id) => rows[id - 1]?.id === id)) return false
  if (decision.outcome !== 'lost') return true
  const quote = decision.refusal
  if (!quote || quote.length < 3) return false
  return decision.evidence.some((id) => {
    const row = rows[id - 1]
    return row?.role === 'client' && row.text.includes(quote)
  })
}

const consent = { consent: z.literal(true), session: z.uuid() }
export const normalizeRequest = z.strictObject({ ...consent, fields: sampleSchema })
export const analyzeRequest = z.strictObject({ ...consent, messages: fragmentSchema })
export const batchRequest = z.strictObject({
  ...consent,
  dialogs: z.array(fragmentSchema).min(1).max(batchSize),
})

const dialogId = z.int().min(1).max(batchSize)
const resultId = z.object({ dialogId })
const batchItem = decisionSchema.extend({ dialogId })
const modelItem = z.preprocess(
  fillCategory,
  batchItem.extend({
    evidence: z
      .array(
        z
          .int()
          .min(1)
          .max(batchSize * fragmentSize),
      )
      .min(1)
      .max(fragmentSize),
  }),
)
const envelope = z.strictObject({ results: z.array(z.unknown()).min(1).max(batchSize) })

// У модели номера реплик уникальны во всём пакете. В браузере они локальны для чата.
export function verifiedResults(raw: unknown, dialogs: Fragment[], source: 'model' | 'api') {
  const parsed = envelope.safeParse(raw)
  if (!parsed.success) return []
  const items = parsed.data.results
  const ids = items.map((item) => resultId.safeParse(item).data?.dialogId)
  const accepted: z.infer<typeof batchItem>[] = []
  for (const item of items) {
    const result = (source === 'model' ? modelItem : batchItem).safeParse(item)
    if (!result.success) continue
    const { dialogId, ...decision } = result.data
    const rows = dialogs[dialogId - 1]
    if (!rows || ids.indexOf(dialogId) !== ids.lastIndexOf(dialogId)) continue
    if (source === 'model')
      decision.evidence = decision.evidence.map((id) => id - (dialogId - 1) * fragmentSize)
    if (supported(decision, rows)) accepted.push({ dialogId, ...decision })
  }
  return accepted
}
