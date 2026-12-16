import type { Message } from '../../../shared/message'

// Для личного чата с подтверждёнными ролями. Учитываем только конец выгрузки.
export function summarizeDialog(messages: Message[], businessId: string | null) {
  let clientMessages = 0
  let pending = 0
  for (const message of messages) {
    if (message.senderId === businessId) {
      pending = 0
    } else {
      clientMessages++
      pending++
    }
  }
  return { clientMessages, businessMessages: messages.length - clientMessages, pending }
}
