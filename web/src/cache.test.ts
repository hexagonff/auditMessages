import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { clearCache, lookup, mappingKey, remember } from './cache'

it('повторно использует правило по структуре, различает изменения и очищает кеш', async () => {
  const key = await mappingKey(['id', 'sender', 'date', 'body'])
  const rule = { id: 0, sender: 1, time: 2, text: 3, chat: -1 }
  expect(await remember(key, rule)).toBe(true)
  expect(await lookup(await mappingKey(['id', 'sender', 'date', 'body']))).toEqual(rule)
  expect(await lookup(await mappingKey(['sender', 'id', 'date', 'body']))).toBeUndefined()
  await clearCache()
  expect(await lookup(key)).toBeUndefined()
})
