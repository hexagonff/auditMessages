import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { clearCache, keyFor, lookup, remember } from './cache'

it('повторно использует правило по структуре, различает изменения и очищает кеш', async () => {
  const key = await keyFor('mapping', ['id', 'x'])
  const rule = { id: 0 }
  expect(await remember(key, rule)).toBe(true)
  expect(await lookup(await keyFor('mapping', ['id', 'x']))).toEqual(rule)
  expect(await lookup(await keyFor('mapping', ['x', 'id']))).toBeUndefined()
  expect(await lookup(await keyFor('decision', ['id', 'x']))).toBeUndefined()
  await clearCache()
  expect(await lookup(key)).toBeUndefined()
})
