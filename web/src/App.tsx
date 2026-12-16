import { CircleHelp, FileUp, LoaderCircle, Play, ReceiptText, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DialogPreview } from './DialogPreview'
import { demo } from './import/demo'
import type { Preview, Result } from './import/preview.worker'

type State =
  | { mode: 'ready' | 'loading' }
  | { mode: 'error'; error: string }
  | { mode: 'preview'; data: Preview; demo: boolean }

export default function App() {
  const [state, setState] = useState<State>({ mode: 'ready' })
  const file = useRef<HTMLInputElement>(null)
  const help = useRef<HTMLDialogElement>(null)
  const worker = useRef<Worker | null>(null)
  useEffect(() => () => worker.current?.terminate(), [])

  function load(source: File | 'demo') {
    setState({ mode: 'loading' })
    const task = new Worker(new URL('./import/preview.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.current = task
    function finish(next: State) {
      task.terminate()
      worker.current = null
      setState(next)
    }
    task.onmessage = ({ data }: MessageEvent<Result>) => {
      if ('error' in data) finish({ mode: 'error', error: data.error })
      else finish({ mode: 'preview', data: data.preview, demo: source === 'demo' })
    }
    task.onerror = () =>
      finish({ mode: 'error', error: 'Ошибка чтения. Попробуйте загрузить файл ещё раз.' })
    task.postMessage(source)
  }

  return (
    <div className="mx-auto flex min-h-svh max-w-6xl flex-col px-6 md:px-12">
      <header className="flex items-center justify-between gap-4 py-6 sm:py-9">
        <a
          href="/"
          className="flex items-center gap-2 text-xl font-extrabold tracking-tight sm:text-2xl"
        >
          <ReceiptText aria-hidden className="text-accent" size={32} strokeWidth={2.5} />
          Мимо кассы
        </a>
        <button
          type="button"
          aria-label="Как выгрузить чат"
          className="link"
          onClick={() => help.current?.showModal()}
        >
          <CircleHelp size={18} aria-hidden />
          <span className="hidden sm:inline">Как выгрузить чат</span>
          <span className="sm:hidden">Экспорт</span>
        </button>
      </header>
      <main className="my-auto py-8">
        {state.mode === 'preview' ? (
          <DialogPreview
            preview={state.data}
            isDemo={state.demo}
            onReset={() => setState({ mode: 'ready' })}
          />
        ) : (
          <div className="grid items-center gap-14 lg:grid-cols-[1.25fr_1fr]">
            <section>
              <h1 className="text-[clamp(2.6rem,5.1vw,4.6rem)] leading-[1.06] font-extrabold tracking-[-0.05em] text-balance">
                Кто из клиентов ждёт ответа?
              </h1>
              <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
                Загрузите чат из Telegram и укажите, кто отвечает за бизнес. Мы покажем, какие
                сообщения остались без ответа в конце диалога.
              </p>
              <input
                ref={file}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(event) => {
                  const picked = event.target.files?.[0]
                  event.target.value = ''
                  if (picked) load(picked)
                }}
              />
              <div className="mt-9 flex flex-wrap gap-3">
                <button
                  className="action primary"
                  type="button"
                  disabled={state.mode === 'loading'}
                  onClick={() => file.current?.click()}
                >
                  {state.mode === 'loading' ? (
                    <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
                  ) : (
                    <FileUp aria-hidden size={20} />
                  )}
                  {state.mode === 'loading' ? 'Загрузка…' : 'Загрузить чат'}
                </button>
                <button
                  className="action"
                  type="button"
                  disabled={state.mode === 'loading'}
                  onClick={() => load('demo')}
                >
                  <Play size={17} aria-hidden fill="currentColor" />
                  Открыть демо
                </button>
              </div>
              <p className="mt-4 text-sm text-muted">Один личный чат в формате JSON до 5 МБ</p>
              {state.mode === 'error' && (
                <p role="alert" className="mt-4 font-semibold text-red-800">
                  {state.error}
                </p>
              )}
            </section>
            <aside className="receipt" aria-label="Пример диалога">
              <div className="flex items-center justify-between border-b border-dashed border-slate-300 pb-4">
                <span className="text-lg font-extrabold">Чек переписки</span>
                <span className="text-sm text-muted">Демо</span>
              </div>
              {demo.messages.map((message) => (
                <div key={message.id} className="my-5">
                  <div className="mb-1 flex justify-between text-sm font-bold text-muted">
                    <span>{message.from}</span>
                    <time>
                      {new Date(Number(message.date_unixtime) * 1000).toLocaleTimeString('ru', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="font-semibold">{message.text}</p>
                </div>
              ))}
              <div className="mt-6 border-t border-dashed border-slate-300 pt-5">
                <span className="stamp">Без ответа</span>
              </div>
            </aside>
          </div>
        )}
      </main>
      <footer className="flex items-center gap-2 py-7 text-sm text-muted">
        <ShieldCheck aria-hidden size={19} /> Переписка остаётся в вашем браузере
      </footer>
      <dialog
        ref={help}
        aria-labelledby="export-heading"
        className="m-auto w-[min(90%,30rem)] rounded-2xl p-7 text-ink shadow-lg backdrop:bg-slate-950/35"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="export-heading" className="text-xl font-extrabold">
            Экспорт из Telegram Desktop
          </h2>
          <button type="button" aria-label="Закрыть" onClick={() => help.current?.close()}>
            <X />
          </button>
        </div>
        <ol className="mt-5 list-decimal space-y-3 pl-5 text-muted">
          <li>Откройте личный чат в Telegram на компьютере.</li>
          <li>В меню чата выберите «Экспорт истории чата».</li>
          <li>Отключите медиафайлы, выберите формат JSON и запустите экспорт.</li>
          <li>
            Загрузите сюда файл <b>result.json</b> из папки экспорта.
          </li>
        </ol>
      </dialog>
    </div>
  )
}
