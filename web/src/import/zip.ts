import { Unzip, UnzipInflate } from 'fflate'

// Считаем реальные байты при распаковке, не доверяем размерам в каталоге ZIP.
export function unzipSelected(bytes: Uint8Array, pattern: RegExp, limit: number) {
  const files: Record<string, Uint8Array> = Object.create(null)
  let remaining = 16 * 1024 * 1024
  let entries = 0
  let pending = 0
  const unzip = new Unzip((file) => {
    if (++entries > limit) throw new Error()
    const name = file.name.replaceAll('\\', '/')
    if (!pattern.test(name) || name.startsWith('/') || name.split('/').includes('..')) return
    pending++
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
      if (files[name]) throw new Error()
      files[name] = part
      pending--
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  for (let offset = 0; offset < bytes.length; offset += 1024) {
    unzip.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length)
  }
  if (pending) throw new Error()
  return files
}
