import { z } from 'zod'

export const model = '@cf/zai-org/glm-4.7-flash'
export const version = { mapping: `${model}:v3`, decision: `${model}:v2` }
export const budget = 5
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
  id: z.int().min(1).max(6),
  role: z.enum(['client', 'business']),
  text: z.string().trim().min(1).max(280),
})
export const fragmentSchema = z
  .array(snippet)
  .min(1)
  .max(6)
  .refine(
    (rows) => rows.every((row, i) => row.id === i + 1) && rows.some((row) => row.role === 'client'),
  )
export type Fragment = z.infer<typeof fragmentSchema>
export const decisionSchema = z.strictObject({
  intent: z.string().trim().min(1).max(120),
  outcome: z.enum(['lost', 'won', 'unknown']),
  category: z.string().trim().min(1).max(48),
  reason: z.string().trim().min(1).max(180),
  confidence: z.number().min(0).max(1),
  evidence: z.array(snippet.shape.id).min(1).max(6),
  refusal: z.string().trim().max(160).optional(),
})
export type Decision = z.infer<typeof decisionSchema>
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
