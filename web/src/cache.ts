import Dexie from 'dexie'
import { type Mapping, mappingVersion } from '../../shared/ai'

const db = new Dexie('mimo-kassy')
db.version(1).stores({ results: 'id' })
const results = db.table<{ id: string; value: unknown }, string>('results')
export async function mappingKey(input: unknown) {
  if (!crypto.subtle) return ''
  const bytes = new TextEncoder().encode(JSON.stringify([mappingVersion, 'mapping', input]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
export async function lookup(id: string) {
  if (!id) return
  return (await results.get(id).catch(() => undefined))?.value
}
export async function remember(id: string, value: Mapping) {
  if (!id) return false
  return results.put({ id, value }).then(
    () => true,
    () => false,
  )
}
export async function clearCache() {
  await results.clear()
}
