import { strToU8, zipSync } from 'fflate'
import { expect, it } from 'vitest'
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
  const xml = `<worksheet><sheetData>
  <row><c t="inlineStr"><is><t>sender</t></is></c><c t="inlineStr"><is><t>text</t></is></c><c t="inlineStr"><is><t>date</t></is></c></row>
  <row><c r="A2" t="s"><v>0</v></c><c t="inlineStr"><is><t>Тест</t></is></c><c><v>46023.5</v></c></row>
  <row><c t="s"><v>0</v></c><c><f>1+2</f><v>3</v></c><c><v>46023</v></c></row></sheetData></worksheet>`
  const bytes = zipSync({
    'xl/worksheets/sheet1.xml': strToU8(xml),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>клиент</t></si></sst>'),
  })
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
