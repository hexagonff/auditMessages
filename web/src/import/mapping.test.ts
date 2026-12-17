import { zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { utils, write } from 'xlsx'
import { sampleSchema } from '../../../shared/ai'
import { checkMapping, describe, guess, normalize, timestamp } from './mapping'
import { jsonTables, readSource } from './tables'
import { excelRows } from './xlsx'

it('переносит родительский ID диалога, сохраняет текст и не выводит значения в структуру', () => {
  const rows = [
    { id: 2, author: { key: 'Лютик' }, when: '2026-01-02T10:00:00Z', private: '  тест  ' },
    { id: 1, author: { key: 'Ромашка' }, when: '2026-01-01T10:00:00Z', private: 'тайна' },
  ]
  const table = jsonTables({
    export: {
      cases: [
        { id: 'a', events: [...rows, rows[0], null, { id: 5 }] },
        { id: 'b', events: rows },
      ],
    },
  })[0]
  if (!table) throw new Error()
  expect(table.headers).toEqual(['id', 'author.key', 'when', 'private', '↑.id'])
  const sample = JSON.stringify(describe(table))
  expect(sample).not.toMatch(/Лютик|тайна|Ромашка|тест|private|2026/)
  const rule = checkMapping(table, { chat: 4, id: 0, time: 2, text: 3, sender: 1 })
  const result = normalize(table, rule)
  expect(result.dialogs).toHaveLength(2)
  expect(result.skipped).toBe(3)
  expect(result.dialogs[0]?.messages[1]).toMatchObject({
    text: '  тест  ',
    senderRole: 'unknown',
    chatId: 'a',
  })
  expect(() => checkMapping(table, { ...rule, time: 3, text: 2 })).toThrow()
  expect(() => normalize(table, { ...rule, id: 3 })).toThrow()
  expect(() => checkMapping({ ...table, rows: table.rows.slice(0, 1) }, rule)).toThrow()
})
it('показывает ИИ вложенность и повторы без значений и отклоняет группировку по автору', () => {
  const cases = ['first-private-key', 'second-private-key'].map((id) => ({
    id,
    entries: Array.from({ length: 24 }, (_, i) => ({
      id: i + 1,
      from: i % 2 ? 'Оператор' : `Гость ${id}`,
      from_id: i % 2 ? 'operator-555' : `guest-${id}`,
      text: 'Частный текст',
      date: '2026-03-01T10:00',
    })),
  }))
  const table = jsonTables({ cases })[0]
  if (!table) throw new Error()
  const sample = sampleSchema.parse(describe(table))
  expect(sample[0]).toMatchObject({ hint: 'id', parent: false, pattern: [0, 1, 2, 3, 4] })
  expect(sample[5]).toMatchObject({ hint: 'id', parent: true, pattern: [0, 0, 0, 3, 3] })
  expect(sample[2]).toMatchObject({ hint: 'from id', parent: false, pattern: [0, 1, 0, 3, 1] })
  expect(JSON.stringify(sample)).not.toMatch(/Оператор|Гость|555|private|Частный|2026/)
  const rule = { text: 3, time: 4, sender: 1, chat: 5, id: 0 }
  expect(checkMapping(table, rule)).toEqual(rule)
  expect(() => checkMapping(table, { ...rule, chat: 2 })).toThrow('↑.id')
  expect(() => checkMapping(table, { ...rule, chat: -1 })).toThrow('↑.id')
})

it('разбирает CSV с кавычками и переводами строк и отклоняет несуществующую дату', async () => {
  const source =
    'chat_id;sender;text;time\n1;клиент;"тест;\nответ";01.03.2026 10:00\n1;менеджер;ок;1770000000000\n1;клиент;ошибка;31.02.2026'
  const tables = await readSource(new File([source], 'crm.csv'))
  if (!Array.isArray(tables) || !tables[0]) throw new Error()
  const data = normalize(tables[0], guess(tables[0].headers))
  expect(data.skipped).toBe(1)
  expect(data.dialogs[0]?.messages[1]?.text).toBe('тест;\nответ')
  expect(timestamp('1770000000')).toBe(timestamp('1770000000000'))
})
it('читает значения и общие строки Excel, исключает формулы', async () => {
  const book = utils.book_new()
  const sheet = utils.aoa_to_sheet([
    ['sender', 'text', 'date'],
    ['клиент', 'Тест', 46023.5],
    ['клиент', '', 46023],
  ])
  sheet.B3 = { t: 'n', v: 3, f: '1+2' }
  utils.book_append_sheet(book, sheet, 'Чат')
  utils.book_append_sheet(book, utils.aoa_to_sheet([['пропуск']]), 'Лист 2')
  const bytes = write(book, { type: 'array', bookType: 'xlsx', compression: true, bookSST: true })
  expect(excelRows(new Uint8Array(bytes))[0]).toEqual(['sender', 'text', 'date'])
  const tables = await readSource(new File([new Uint8Array(bytes)], 'test.xlsx'))
  if (!Array.isArray(tables) || !tables[0]) throw new Error()
  const data = normalize(tables[0], guess(tables[0].headers))
  expect(data.skipped).toBe(1)
  expect(data.dialogs[0]?.messages[0]).toMatchObject({
    senderId: 'клиент',
    text: 'Тест',
    timestamp: new Date(2026, 0, 1, 12).getTime(),
  })
  expect(() =>
    excelRows(zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(17 * 1024 * 1024) })),
  ).toThrow()
})
it('отличает Telegram от стороннего JSON и ограничивает размер файла', async () => {
  const data = await readSource(new File(['{"id":2,"messages":[]}'], 't.json'))
  expect(data).toMatchObject({ dialogs: [{ messages: [] }] })
  await expect(readSource(new File(['{'], 'a.json'))).rejects.toThrow('JSON')
  await expect(readSource(new File([new Uint8Array(6 * 1024 * 1024)], 'b.csv'))).rejects.toThrow(
    '5 МБ',
  )
})
