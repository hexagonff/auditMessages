import { z } from 'zod'

export const messageSchema = z.object({
  id: z.string().min(1),
  chatId: z.string().min(1),
  senderId: z.string().min(1),
  senderRole: z.enum(['business', 'client', 'unknown']),
  timestamp: z.int().nonnegative(), // Unix time in milliseconds
  text: z.string(),
})

export type Message = z.infer<typeof messageSchema>
