import { zipSync } from 'fflate'
import { read, utils } from 'xlsx'
import { maxFields } from '../../../shared/ai'
import { unzipSelected } from './zip'

// Передаём SheetJS только проверенные части книги.
function workbook(bytes: Uint8Array) {
  const files = unzipSelected(
    bytes,
    /^(\[Content_Types\]\.xml|_rels\/\.rels|(?:xl|docProps)\/[\w./-]+\.(?:xml|rels))$/,
    256,
  )
  if (!files['xl/workbook.xml']) throw new Error()
  return zipSync(files, { level: 0 })
}

export function excelRows(bytes: Uint8Array) {
  const book = read(workbook(bytes), { type: 'array', sheets: 0, cellHTML: false, cellText: false })
  const sheet = book.Sheets[book.SheetNames[0] ?? '']
  if (!sheet || book.Workbook?.WBProps?.date1904) throw new Error()
  // Идём по реально найденным ячейкам, не по потенциально огромному диапазону !ref.
  const rows = new Map<number, string[]>()
  let remaining = 16 * 1024 * 1024
  for (const key of Object.keys(sheet)) {
    if (!/^[A-Z]+\d+$/.test(key)) continue
    const cell = sheet[key]
    if (!cell || cell.f || cell.t === 'e' || cell.v == null) continue
    const { r, c } = utils.decode_cell(key)
    const value = String(cell.v)
    remaining -= value.length
    if (remaining < 0 || c >= maxFields || rows.size > 100000) throw new Error()
    const row = rows.get(r) ?? []
    row[c] = value
    rows.set(r, row)
  }
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => Array.from(row, (v) => v ?? ''))
}
