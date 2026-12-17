import { Unzip, UnzipInflate, zipSync } from 'fflate'
import { read, utils } from 'xlsx'
import { maxFields } from '../../../shared/ai'

// Передаём SheetJS только проверенные части книги. Размеры из каталога ZIP ненадёжны.
function workbook(bytes: Uint8Array) {
  const files: Record<string, Uint8Array> = Object.create(null)
  let remaining = 16 * 1024 * 1024
  let entries = 0
  const unzip = new Unzip((file) => {
    if (++entries > 256) throw new Error()
    if (
      !/^(\[Content_Types\]\.xml|_rels\/\.rels|(?:xl|docProps)\/[\w./-]+\.(?:xml|rels))$/.test(
        file.name,
      ) ||
      file.name.includes('..')
    )
      return
    const chunks: Uint8Array[] = []
    let length = 0
    file.ondata = (error, chunk, last) => {
      if (error) throw error
      remaining -= chunk.byteLength
      if (remaining < 0) throw new Error()
      length += chunk.byteLength
      chunks.push(chunk)
      if (!last) return
      const part = new Uint8Array(length)
      let pos = 0
      for (const block of chunks) {
        part.set(block, pos)
        pos += block.byteLength
      }
      files[file.name] = part
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  for (let offset = 0; offset < bytes.length; offset += 1024) {
    unzip.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
  }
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
