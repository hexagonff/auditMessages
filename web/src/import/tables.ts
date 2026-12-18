import Papa from 'papaparse'
import { maxFields } from '../../../shared/ai'
import { instagramSource, instagramZip, isInstagram } from './instagram'
import { previewTelegram, previewTelegramList, telegramColumns } from './telegram'

export type Table = {
  name: string
  headers: string[]
  rows: string[][]
  skipped: number
  excel?: boolean
}
export type Dialog = ReturnType<typeof previewTelegram>
export type Dataset = {
  dialogs: Dialog[]
  skipped: number
  telegram?: { ownerId?: string; skippedChats: number }
  instagram?: { skippedChats: number; skippedFiles: number }
}

function sheet(lines: string[][], excel: boolean): Table {
  const [headers, ...rows] = lines
  if (
    !headers ||
    headers.length < 3 ||
    headers.length > maxFields ||
    headers.some((v) => !v.trim()) ||
    new Set(headers).size !== headers.length ||
    !rows.length
  )
    throw new Error('В первой строке нужны разные названия столбцов, ниже — строки с сообщениями.')
  const valid = rows.filter(
    (row) => row.length === headers.length || (excel && row.length < headers.length),
  )
  return {
    name: excel ? 'Excel · первый лист' : 'CSV',
    headers,
    rows: valid,
    skipped: rows.length - valid.length,
    excel,
  }
}

const isObject = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === 'object' && !Array.isArray(item)

export function jsonTables(input: unknown) {
  type RecordRow = Map<string, string>
  const groups = new Map<string, { headers: Set<string>; rows: RecordRow[]; skipped: number }>()
  let cells = 0
  let expanded = 0
  function visit(value: unknown, path: string, parent: RecordRow, depth: number) {
    if (depth > 10 || groups.size > 40)
      throw new Error('Слишком сложная структура. Выгрузите таблицу сообщений отдельно.')
    if (Array.isArray(value)) {
      const group = groups.get(path) ?? { headers: new Set<string>(), rows: [], skipped: 0 }
      groups.set(path, group)
      for (const row of value) {
        if (!isObject(row)) {
          group.skipped++
          continue
        }
        const fields = visit(row, path, parent, depth + 1)
        if (!fields.size) {
          group.skipped++
          continue
        }
        for (const [key, v] of fields) {
          group.headers.add(key)
          expanded += key.length + v.length
        }
        cells += fields.size
        if (cells > 800000 || expanded > 24 * 1024 * 1024 || group.headers.size > maxFields)
          throw new Error('Слишком много полей. Выгрузите только сообщения.')
        group.rows.push(fields)
      }
      return new Map<string, string>()
    }
    const fields: RecordRow = new Map()
    const children = new Map<string, unknown[]>()
    function flatten(record: Record<string, unknown>, prefix: string, level: number) {
      if (level > 10) throw new Error('Слишком глубокая вложенность JSON.')
      for (const [key, v] of Object.entries(record)) {
        if (key.length > 128) throw new Error('Слишком длинное название поля.')
        const name = prefix + key.replaceAll('\\', '\\\\').replaceAll('.', '\\.')
        if (Array.isArray(v)) children.set(name, v)
        else if (isObject(v)) flatten(v, `${name}.`, level + 1)
        else if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
          fields.set(name, String(v))
      }
    }
    if (isObject(value)) flatten(value, '', depth)
    for (const [key, v] of parent) fields.set(`↑.${key}`, v)
    for (const [key, child] of children) visit(child, `${path}.${key}`, fields, depth + 1)
    return fields
  }
  visit(input, '$', new Map(), 0)
  const tables: Table[] = []
  for (const [name, group] of groups) {
    const headers = [...group.headers]
    if (headers.length < 3 || !group.rows.length) continue
    if (group.rows.length * headers.length > 1500000) throw new Error('Слишком большая таблица.')
    tables.push({
      name,
      headers,
      rows: group.rows.map((row) => headers.map((key) => row.get(key) ?? '')),
      skipped: group.skipped,
    })
  }
  return tables.sort((a, b) => b.rows.length - a.rows.length)
}

function telegramTables(chats: unknown[]) {
  const [table] = jsonTables(telegramColumns(chats))
  if (!table) throw new Error('В сообщениях нет полей для сопоставления.')
  return [{ ...table, name: 'Telegram · сообщения' }]
}

export async function readSource(file: File, asTable = false): Promise<Table[] | Dataset> {
  if (file.size > 5 * 1024 * 1024) throw new Error('Выберите файл размером до 5 МБ.')
  if (/\.zip$/i.test(file.name)) return instagramZip(file, asTable)
  if (/\.xlsx$/i.test(file.name)) {
    try {
      const { excelRows } = await import('./xlsx')
      return [sheet(excelRows(new Uint8Array(await file.arrayBuffer())), true)]
    } catch {
      throw new Error(
        'Не удалось прочитать XLSX. Проверьте первый лист, заголовки и размер распаковки до 16 МБ или сохраните таблицу в CSV.',
      )
    }
  }
  const text = (await file.text()).replace(/^\uFEFF/, '')
  if (/\.csv$/i.test(file.name)) {
    const result = Papa.parse<string[]>(text, {
      skipEmptyLines: 'greedy',
      delimitersToGuess: [',', ';', '\t', '|'],
    })
    if (result.errors.length) throw new Error('Проверьте разделители и кавычки в CSV.')
    return [sheet(result.data, false)]
  }
  let source: unknown
  try {
    source = JSON.parse(text)
  } catch {
    throw new Error('Не удалось прочитать JSON. Проверьте формат файла.')
  }
  if (
    isObject(source) &&
    isObject(source.chats) &&
    Array.isArray(source.chats.list) &&
    ('personal_information' in source ||
      source.chats.list.some((item) => isObject(item) && item.type === 'personal_chat'))
  ) {
    if (asTable)
      return telegramTables(
        source.chats.list.filter((item) => isObject(item) && item.type === 'personal_chat'),
      )
    const profile = source.personal_information
    return previewTelegramList(source.chats.list, isObject(profile) ? profile.user_id : undefined)
  }
  if (
    isObject(source) &&
    Array.isArray(source.messages) &&
    source.id != null &&
    (!source.messages.length ||
      source.messages.some(
        (row) =>
          isObject(row) && (row.type === 'service' || ('from_id' in row && 'date_unixtime' in row)),
      ))
  ) {
    if (asTable) return telegramTables([source])
    const dialog = previewTelegram(source)
    return { dialogs: [dialog], skipped: dialog.skipped }
  }
  if (isInstagram(source)) return instagramSource([{ thread: source, folder: '' }], asTable)
  const tables = jsonTables(source)
  if (!tables.length)
    throw new Error('В JSON не найден массив записей с отправителем, текстом и датой.')
  return tables
}
