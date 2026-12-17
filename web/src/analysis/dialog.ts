import type { Dialog } from '../import/tables'
import type { Selection } from './audit'

type Sender = { id: string; name: string; indices: number[] }

export function selectAccount(sender: Sender, current?: Selection) {
  const next = new Map(current)
  for (const index of sender.indices) next.set(index, sender.id)
  return next
}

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
