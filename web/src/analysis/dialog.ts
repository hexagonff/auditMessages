import type { Message } from '../../../shared/message'
import type { Dialog } from '../import/tables'

type Sender = { id: string; name: string; indices: number[] }

export function commonSenders(dialogs: Dialog[], ownerId?: string) {
  const senders = new Map<string, Sender>()
  for (const [index, dialog] of dialogs.entries()) {
    if (dialog.participants.length > 2 || !dialog.messages.length) continue
    for (const { id, name } of dialog.participants) {
      const sender = senders.get(id) ?? { id, name, indices: [] }
      sender.indices.push(index)
      senders.set(id, sender)
    }
  }
  return [...senders.values()]
    .filter((sender) => sender.indices.length > 1)
    .sort(
      (a, b) =>
        Number(b.id === ownerId) - Number(a.id === ownerId) || b.indices.length - a.indices.length,
    )
}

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
