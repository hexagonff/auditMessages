import { demo } from './demo'
import { previewTelegram } from './telegram'

export type Preview = ReturnType<typeof previewTelegram>
export type Result = { preview: Preview } | { error: string }

async function readFile(file: File): Promise<unknown> {
  if (file.size > 5 * 1024 * 1024) throw new Error('Выберите JSON-файл размером до 5 МБ.')
  try {
    return JSON.parse(await file.text())
  } catch {
    throw new Error('Не удалось прочитать файл. Выберите экспорт Telegram в формате JSON.')
  }
}

self.onmessage = async ({ data }: MessageEvent<File | 'demo'>) => {
  try {
    const preview = previewTelegram(data === 'demo' ? demo : await readFile(data))
    self.postMessage({ preview } satisfies Result)
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Ошибка импорта.',
    } satisfies Result)
  }
}
