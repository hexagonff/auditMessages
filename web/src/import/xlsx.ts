import { Unzip, UnzipInflate } from 'fflate'
import { SaxesParser } from 'saxes'
import { maxFields } from '../../../shared/ai'

// Считаем реально распакованные байты, не доверяем размерам в каталоге ZIP.
function parts(bytes: Uint8Array) {
  const files = new Map<string, string>()
  let remaining = 16 * 1024 * 1024
  let entries = 0
  const unzip = new Unzip((file) => {
    if (++entries > 256) throw new Error()
    if (!/^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(file.name)) return
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let content = ''
    file.ondata = (error, chunk, last) => {
      if (error) throw error
      remaining -= chunk.byteLength
      if (remaining < 0) throw new Error()
      content += decoder.decode(chunk, { stream: !last })
      if (last) files.set(file.name, content)
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  for (let offset = 0; offset < bytes.length; offset += 1024) {
    unzip.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
  }
  return files
}

function xml() {
  const parser = new SaxesParser()
  parser.on('doctype', () => {
    throw new Error()
  })
  return parser
}

// Читаем только строковые и числовые ячейки. Формулы не вычисляются.
export function excelRows(bytes: Uint8Array) {
  const files = parts(bytes)
  if (/date1904=["'](?:true|1)["']/i.test(files.get('xl/workbook.xml') ?? '')) throw new Error()
  const strings: string[] = []
  const source = files.get('xl/sharedStrings.xml')
  if (source) {
    let inText = false
    let value = ''
    const parser = xml()
    parser.on('opentag', (tag) => {
      if (tag.name === 'si') value = ''
      if (tag.name === 't') inText = true
    })
    parser.on('text', (part) => {
      if (inText) value += part
    })
    parser.on('closetag', (tag) => {
      if (tag.name === 't') inText = false
      if (tag.name === 'si') strings.push(value)
    })
    parser.write(source).close()
  }
  const sheet = files.get('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error()
  const rows: string[][] = []
  let row: string[] = []
  let column = 0
  let type = ''
  let value = ''
  let capture = false
  let formula = false
  let remaining = 16 * 1024 * 1024
  const parser = xml()
  parser.on('opentag', (tag) => {
    if (tag.name === 'row') row = []
    if (tag.name === 'c') {
      const letters = tag.attributes.r?.match(/^[A-Z]+/)?.[0]
      column = letters
        ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
        : row.length
      if (column < 0 || column >= maxFields) throw new Error()
      type = tag.attributes.t ?? ''
      value = ''
      formula = false
    }
    if (tag.name === 'f') formula = true
    if (tag.name === 'v' || tag.name === 't') capture = true
  })
  parser.on('text', (part) => {
    if (capture) value += part
  })
  parser.on('closetag', (tag) => {
    capture = false
    if (tag.name === 'c') {
      const cell =
        formula || type === 'e' ? '' : type === 's' ? (strings[Number(value)] ?? '') : value
      remaining -= cell.length
      if (remaining < 0) throw new Error()
      row[column] = cell
    }
    if (tag.name === 'row' && row.some(Boolean)) rows.push(Array.from(row, (v) => v ?? ''))
  })
  parser.write(sheet).close()
  return rows
}
