import {
  CircleHelp,
  FileJson,
  FileUp,
  LoaderCircle,
  ReceiptText,
  ShieldCheck,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Session } from './aiClient'
import { clearCache } from './cache'
import { DialogPreview } from './DialogPreview'
import { demo } from './import/demo'
import { ImportTask, type Jobs } from './import/jobs'
import { MappingView } from './MappingView'

type State =
  | { mode: 'ready' | 'loading' }
  | { mode: 'error'; error: string }
  | {
      mode: 'preview'
      source: Jobs['read']['output']
      task: ImportTask
      session: Session
      isDemo: boolean
    }

export default function App() {
  const [state, setState] = useState<State>({ mode: 'ready' })
  const file = useRef<HTMLInputElement>(null)
  const help = useRef<HTMLDialogElement>(null)
  const worker = useRef<ImportTask | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => () => worker.current?.stop(), [])
  function reset() {
    worker.current?.stop()
    worker.current = null
    if (state.mode === 'preview') state.session.cancel()
    setState({ mode: 'ready' })
  }
  async function load(file: File | 'demo') {
    setNotice('')
    setState({ mode: 'loading' })
    const task = new ImportTask()
    worker.current = task
    try {
      const source = await task.run('read', file)
      setState({ mode: 'preview', source, task, session: new Session(), isDemo: file === 'demo' })
    } catch (error) {
      task.stop()
      setState({ mode: 'error', error: error instanceof Error ? error.message : 'Ошибка чтения.' })
    }
  }
  async function clear() {
    try {
      await clearCache()
      setNotice('Сохранённые правила и результаты удалены.')
    } catch {
      setNotice('Браузер не разрешил очистить хранилище.')
    }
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
      <main className="my-auto py-8 has-[.confirm-account]:mx-auto has-[.confirm-account]:w-full has-[.confirm-account]:max-w-3xl">
        {state.mode === 'preview' && state.isDemo && (
          <p className="mb-5 text-sm font-bold text-indigo-700">
            Демо-файл · Чаты вымышленные. Запросы к ИИ расходуют квоту.
          </p>
        )}
        {state.mode === 'preview' ? (
          state.source.data ? (
            <DialogPreview
              data={state.source.data}
              task={state.task}
              session={state.session}
              onReset={reset}
              edit={async () => {
                const choices = await state.task.run('remap', undefined)
                setState({ ...state, source: { choices } })
              }}
            />
          ) : (
            <MappingView
              choices={state.source.choices}
              task={state.task}
              session={state.session}
              onReset={reset}
            />
          )
        ) : (
          <div className="grid items-center gap-14 lg:grid-cols-[1.25fr_1fr]">
            <section>
              <h1 className="text-[clamp(2.6rem,5.1vw,4.6rem)] leading-[1.06] font-extrabold tracking-[-0.05em] text-balance">
                Где вы теряете клиентов?
              </h1>
              <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
                Загрузите переписки из Telegram, Instagram или CRM. Узнайте, почему клиенты уходят к
                другим и какие причины отказов повторяются чаще всего.
              </p>
              <input
                ref={file}
                type="file"
                accept=".json,.zip,.csv,.xlsx,application/json,application/zip,text/csv"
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
                  {state.mode === 'loading' ? 'Загрузка…' : 'Загрузить файл'}
                </button>
                <button
                  className="action"
                  type="button"
                  disabled={state.mode === 'loading'}
                  onClick={() => load('demo')}
                >
                  <FileJson size={20} aria-hidden />
                  Использовать демо-файл
                </button>
              </div>
              <p className="mt-4 text-sm text-muted">
                Telegram JSON, Instagram JSON или ZIP, таблицы JSON, CSV и XLSX · до 5 МБ
              </p>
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
              <div className="mt-6 border-t border-dashed border-slate-300 pt-7">
                <span className="stamp text-center">Нет вечерней доставки</span>
                <p className="mt-6 text-sm font-semibold text-balance">
                  15 клиентов отказались по этой причине.
                </p>
              </div>
            </aside>
          </div>
        )}
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-4 py-7 text-sm text-muted">
        <p className="flex items-center gap-2">
          <ShieldCheck aria-hidden size={19} className="shrink-0" /> Файл остаётся в браузере. ИИ
          получает только то, что вы подтвердите.
        </p>
        {state.mode === 'preview' && (
          <p>
            Переписка и оценки доступны до закрытия отчёта. Правила импорта можно удалить на
            главной.
          </p>
        )}
        {state.mode !== 'preview' && state.mode !== 'loading' && (
          <button type="button" className="link underline" onClick={clear}>
            Удалить локальные данные
          </button>
        )}
        {notice && <p role="status">{notice}</p>}
      </footer>
      <dialog
        ref={help}
        aria-labelledby="export-heading"
        className="m-auto w-[min(90%,30rem)] rounded-2xl p-7 text-ink shadow-lg backdrop:bg-slate-950/35"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="export-heading" className="text-xl font-extrabold">
            Как выгрузить чат
          </h2>
          <button type="button" aria-label="Закрыть" onClick={() => help.current?.close()}>
            <X />
          </button>
        </div>
        <h3 className="mt-5 font-bold">Telegram Desktop</h3>
        <ol className="mt-2 list-decimal space-y-3 pl-5 text-muted">
          <li>Для одного чата выберите в его меню «Экспорт истории чата».</li>
          <li>Для нескольких чатов экспортируйте данные Telegram с личными переписками.</li>
          <li>Отключите медиафайлы и выберите формат JSON. Лимит файла — 5 МБ.</li>
          <li>
            Загрузите <b>result.json</b>, проверьте аккаунт бизнеса и исключите личные чаты.
          </li>
        </ol>
        <h3 className="mt-5 font-bold">Instagram</h3>
        <ol className="mt-2 list-decimal space-y-3 pl-5 text-muted">
          <li>
            В Центре аккаунтов выберите профиль Instagram и запросите экспорт сообщений на
            устройство в формате JSON.
          </li>
          <li>
            Загрузите ZIP до 5 МБ. Если архив больше, соберите отдельный ZIP из файлов{' '}
            <b>message_1.json</b>, <b>message_2.json</b> и других частей нужных чатов. Сохраните
            папки диалогов.
          </li>
          <li>
            Для одной части чата можно загрузить сам JSON. Проверьте имена участников и выберите
            аккаунт бизнеса.
          </li>
        </ol>
        <h3 className="mt-5 font-bold">Выгрузка из CRM</h3>
        <p className="mt-2 text-muted">
          Подойдёт массив записей JSON, CSV в UTF-8 или первый лист XLSX с заголовками. Нужны текст,
          дата и отправитель. Для нескольких чатов укажите столбец с номером диалога.
        </p>
      </dialog>
    </div>
  )
}
