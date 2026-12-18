import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Store,
  TriangleAlert,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Session } from './aiClient'
import { defaults, type Finding, type Selection } from './analysis/audit'
import { commonSenders, selectAccount } from './analysis/dialog'
import type { ImportTask } from './import/jobs'
import type { Dataset, Dialog } from './import/tables'
import { Report } from './Report'

type Props = {
  data: Dataset
  onReset: () => void
  task: ImportTask
  session: Session
  edit: (reviewChat: boolean) => void | Promise<void>
  saved?: boolean
}

export function DialogPreview({ data, onReset, task, session, edit, saved }: Props) {
  const { dialogs, skipped, telegram, instagram } = data
  const skippedChats = telegram?.skippedChats ?? instagram?.skippedChats ?? 0
  const [index, setIndex] = useState(0)
  const [page, setPage] = useState(0)
  const [selection, setSelection] = useState<Selection>(() => new Map())
  const [settings, setSettings] = useState(defaults)
  const [findings, setFindings] = useState<Finding[]>()
  const [error, setError] = useState('')
  const [editError, setEditError] = useState('')
  const [busy, setBusy] = useState(false)
  const senders = useMemo(
    () => (dialogs.length < 2 ? [] : commonSenders(dialogs, telegram?.ownerId)),
    [dialogs, telegram],
  )
  const [senderIndex, setSenderIndex] = useState(0)
  const [manual, setManual] = useState(false)
  const sender = senders[senderIndex]
  const quick = !!sender && !manual
  const assigned = sender?.indices.every((i) => selection.get(i) === sender.id)
  const dialog = dialogs[index]
  const business = selection.get(index)
  if (!dialog) return null
  const multiple = dialogs.length > 1
  const size = 10
  const count = dialog.messages.length
  const ambiguous = !quick && count > 0 && dialog.participants.length > 2
  function select(role: string | null | undefined) {
    const next = new Map(selection)
    if (role === undefined) next.delete(index)
    else next.set(index, role)
    setSelection(next)
  }
  async function editFields() {
    if (busy) return
    setBusy(true)
    setEditError('')
    try {
      await edit(ambiguous)
      if (!ambiguous) window.scrollTo(0, 0)
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Не удалось открыть поля.')
    } finally {
      setBusy(false)
    }
  }
  async function audit() {
    if (busy) return
    const chosen = quick ? selectAccount(sender) : selection
    if (!chosen.size) return
    setBusy(true)
    setError('')
    try {
      if (settings.from && settings.to && settings.from > settings.to)
        throw new Error('Дата начала должна быть не позже даты окончания.')
      const results = await task.run('audit', { selection: chosen, settings })
      setSelection(chosen)
      setFindings(results)
      window.scrollTo(0, 0)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка анализа.')
    } finally {
      setBusy(false)
    }
  }
  if (findings)
    return (
      <Report
        initial={findings}
        dialogs={dialogs}
        selection={selection}
        session={session}
        skipped={skipped}
        back={() => setFindings(undefined)}
        onReset={onReset}
      />
    )
  const header = (
    <>
      <div className="flex flex-wrap justify-between gap-2 max-[360px]:[&_.link]:text-xs">
        <button type="button" className="link" onClick={onReset}>
          <ArrowLeft size={18} className="max-[360px]:hidden" aria-hidden />
          Закрыть и очистить
        </button>
        {!ambiguous && (
          <button type="button" className="link" onClick={editFields} disabled={busy}>
            Изменить поля
          </button>
        )}
      </div>
      {editError && (
        <p role="alert" className="mt-3 text-red-800">
          {editError}
        </p>
      )}
      {instagram && instagram.skippedFiles > 0 && (
        <p className="mt-4 text-amber-900">
          Не удалось прочитать файлов Instagram — {instagram.skippedFiles}. Часть переписки может
          отсутствовать.
        </p>
      )}
      {skippedChats > 0 && (
        <p className="mt-4 text-amber-900">
          Пропущено чатов — {skippedChats}. Учитываем только уникальные личные диалоги с текстовыми
          сообщениями и не более чем двумя участниками.
        </p>
      )}
      {skipped > 0 && (
        <p className="mt-4 text-amber-900">
          Пропущено записей — {skipped}. Среди них могут быть ответы.
        </p>
      )}
      {saved === false && (
        <p className="mt-3 text-amber-900">Не удалось сохранить правило в браузере.</p>
      )}
    </>
  )
  const account = sender && (
    <div className="flex min-w-0 items-center gap-3 sm:gap-4">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#c94318] sm:size-14">
        <Store size={26} aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        {senders.length > 1 ? (
          <select
            className="select max-w-md"
            aria-label="Общий отправитель от бизнеса"
            value={senderIndex}
            disabled={busy}
            onChange={(e) => setSenderIndex(Number(e.target.value))}
          >
            {senders.map(({ id, name }, i) => (
              <option value={i} key={id}>
                {name === id ? name : `${name} · ${id}`}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-xl font-extrabold wrap-anywhere sm:text-2xl">{sender.name}</p>
        )}
        {sender.id === telegram?.ownerId && <p className="note">Владелец выгрузки Telegram</p>}
        {instagram && <p className="note">Instagram · Проверьте имя в выбранных чатах</p>}
        {!quick && (
          <p className="note">
            Участвует в {sender.indices.length} из {dialogs.length} чатов
          </p>
        )}
      </div>
    </div>
  )
  const { from, to } = settings
  const period = (
    <details className="group min-w-0">
      <summary className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <ChevronDown size={18} aria-hidden className="group-open:rotate-180" />
        Расширенные настройки
        <span className="ml-auto font-medium text-muted max-sm:ml-6">
          {from && `С ${from.split('-').reverse().join('.')} `}
          {to && `${from ? 'по' : 'По'} ${to.split('-').reverse().join('.')}`}
          {!from && !to && <span className="max-sm:hidden">Весь период</span>}
        </span>
      </summary>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(['from', 'to'] as const).map((key) => (
          <label className="field" key={key}>
            {key === 'from' ? 'С даты' : 'По дату'}
            <input
              type="date"
              value={settings[key]}
              disabled={busy}
              onChange={(e) => {
                setError('')
                setSettings({ ...settings, [key]: e.target.value })
              }}
            />
          </label>
        ))}
      </div>
      {from || to ? (
        <button
          type="button"
          className="link mt-3 underline"
          disabled={busy}
          onClick={() => {
            setSettings(defaults)
            setError('')
          }}
        >
          Сбросить даты
        </button>
      ) : (
        <p className="note mt-3">Оставьте даты пустыми, чтобы учесть весь период.</p>
      )}
    </details>
  )
  const alert = error && (
    <p role="alert" className="text-red-800">
      {error}
    </p>
  )
  if (quick)
    return (
      <section className="mx-auto max-w-3xl">
        {header}
        <form
          className="mt-5 grid grid-cols-1 gap-5 rounded-2xl bg-white p-5 sm:gap-7 sm:p-9"
          onSubmit={(e) => {
            e.preventDefault()
            audit()
          }}
        >
          <h1 className="text-[1.625rem] leading-tight font-extrabold tracking-tight text-balance sm:text-4xl">
            Кто отвечает клиентам от лица бизнеса?
          </h1>
          {account}
          <p className="text-sm leading-relaxed sm:text-base">
            Этот аккаунт встречается{' '}
            <strong>
              в {sender.indices.length} из {dialogs.length} чатов.
            </strong>{' '}
            Его сообщения будем считать ответами бизнеса, а сообщения собеседников — сообщениями
            клиентов.
          </p>
          <div className="grid gap-3 max-[360px]:text-sm sm:grid-cols-[1.15fr_1fr]">
            <button type="submit" className="action confirm-account" disabled={busy}>
              <Check size={20} strokeWidth={2.5} className="max-[360px]:hidden" aria-hidden />
              {busy ? 'Считаем…' : 'Подтвердить и рассчитать'}
            </button>
            <button
              type="button"
              className="action"
              disabled={busy}
              onClick={() => {
                setManual(true)
                setError('')
              }}
            >
              <SlidersHorizontal size={18} aria-hidden />
              Настроить вручную
            </button>
          </div>
          <div className="border-t border-slate-200 pt-5">{period}</div>
          {alert}
        </form>
      </section>
    )
  const fieldWarning = ambiguous && (
    <div className="grid gap-4 rounded-2xl border border-orange-200 bg-orange-50 p-5 sm:p-6">
      <div role="alert" className="grid gap-3 text-sm leading-relaxed max-sm:leading-5">
        <h2 className="flex items-center gap-2 text-xl leading-tight font-extrabold">
          <TriangleAlert size={22} className="shrink-0 text-orange-800" aria-hidden />
          Проверьте настройки полей
        </h2>
        <p>
          В чате больше двух участников. Возможно, несколько переписок объединились в одну. Чтобы
          разделить их, измените поле <strong>«Номер диалога»</strong>.
        </p>
        <p>
          Если отвечают несколько менеджеров, выберите столбец с ролями в поле
          <strong> «Отправитель или роль»</strong>.
        </p>
      </div>
      <button
        type="button"
        className="action primary max-sm:px-2 max-sm:text-sm"
        onClick={editFields}
        disabled={busy}
      >
        <ArrowLeft size={18} className="shrink-0 max-[360px]:hidden" aria-hidden />
        Вернуться и исправить поля
      </button>
    </div>
  )
  return (
    <section>
      {header}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="title wrap-anywhere">
          {multiple ? 'Выберите рабочие диалоги' : dialog.title}
        </h1>
        {sender && (
          <button
            type="button"
            className="link underline"
            disabled={busy}
            onClick={() => {
              setManual(false)
              setError('')
              window.scrollTo(0, 0)
            }}
          >
            К быстрому выбору
          </button>
        )}
      </div>
      <p className="mt-2 mb-5 text-muted max-sm:text-sm" aria-live="polite">
        {instagram && 'Instagram · '}
        {telegram && multiple && 'Telegram · '}
        {(instagram || telegram) &&
          multiple &&
          `Сообщений — ${dialogs.reduce((n, d) => n + d.messages.length, 0)}. `}
        {multiple
          ? `Выбрано ${selection.size} из ${dialogs.length}`
          : `Текстовых сообщений — ${count}`}
      </p>
      {sender && (
        <section className="panel mb-6 grid items-center gap-4 md:grid-cols-[1fr_auto]">
          {account}
          {assigned ? (
            <a href="#analysis-settings" className="action primary">
              Перейти к расчёту
            </a>
          ) : (
            <button
              type="button"
              className="action"
              disabled={busy}
              onClick={() => setSelection(selectAccount(sender, selection))}
            >
              {sender.indices.length === dialogs.length
                ? 'Выбрать все чаты'
                : 'Выбрать чаты аккаунта'}
            </button>
          )}
        </section>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.6fr]">
        {!multiple && fieldWarning}
        {multiple && (
          <aside className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-extrabold">Диалоги</h2>
              {selection.size > 0 && (
                <button
                  type="button"
                  className="link underline"
                  disabled={busy}
                  onClick={() => setSelection(new Map())}
                >
                  Сбросить выбор
                </button>
              )}
            </div>
            <p className="note my-2">
              Откройте чат, чтобы изменить роль или исключить его из расчёта.
            </p>
            {dialogs.slice(page * size, (page + 1) * size).map((item, i) => {
              const n = page * size + i
              return (
                <button
                  type="button"
                  key={n}
                  disabled={busy}
                  onClick={() => setIndex(n)}
                  aria-pressed={index === n}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold aria-pressed:bg-slate-100"
                >
                  {selection.has(n) && (
                    <Check aria-label="Выбран" size={18} className="shrink-0 text-emerald-700" />
                  )}
                  <span className="truncate">{item.title}</span>
                  <span className="ml-auto text-sm text-muted">{item.messages.length}</span>
                </button>
              )
            })}
            {dialogs.length > size && (
              <div className="mt-3 flex items-center justify-between gap-4">
                <button
                  type="button"
                  aria-label="Назад"
                  className="action"
                  disabled={page === 0}
                  onClick={() => {
                    setPage(page - 1)
                    setIndex((page - 1) * size)
                  }}
                >
                  <ChevronLeft />
                </button>
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  {page + 1} / {Math.ceil(dialogs.length / size)}
                </span>
                <button
                  type="button"
                  aria-label="Дальше"
                  className="action"
                  disabled={(page + 1) * size >= dialogs.length}
                  onClick={() => {
                    setPage(page + 1)
                    setIndex((page + 1) * size)
                  }}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </aside>
        )}
        <div
          className={multiple ? 'min-w-0' : 'min-w-0 lg:col-start-2 lg:row-start-1 lg:row-span-2'}
        >
          {multiple && (
            <h2 className="mb-3 text-2xl font-extrabold wrap-anywhere">{dialog.title}</h2>
          )}
          {!count ? (
            <p>В этом чате нет доступных текстовых сообщений. Выберите другой файл.</p>
          ) : ambiguous ? (
            multiple && <div className="mb-5">{fieldWarning}</div>
          ) : (
            <fieldset disabled={busy} className="mb-5">
              <legend className="font-bold">
                {multiple ? 'Кто отвечает за бизнес в этом чате?' : 'Кто отвечает за бизнес?'}
              </legend>
              <div className="mt-3 flex flex-wrap gap-3">
                {dialog.participants.map(({ id, name }) => (
                  <label
                    key={id}
                    className="action max-w-full cursor-pointer has-checked:border-indigo-600"
                  >
                    <input
                      type="radio"
                      name="business"
                      checked={business === id}
                      onChange={() => select(id)}
                    />
                    <span className="wrap-anywhere">
                      {name}
                      {dialog.participants.every((p) => p.name === name) &&
                      dialog.participants.length > 1
                        ? ` · ${id}`
                        : ''}
                    </span>
                  </label>
                ))}
                {dialog.participants.length === 1 && (
                  <label className="action cursor-pointer">
                    <input
                      type="radio"
                      name="business"
                      checked={business === null}
                      onChange={() => select(null)}
                    />
                    Писал только клиент
                  </label>
                )}
              </div>
              {multiple && business !== undefined && (
                <button
                  type="button"
                  className="link mt-4 underline"
                  onClick={() => select(undefined)}
                >
                  Исключить чат
                </button>
              )}
            </fieldset>
          )}
          {count > 0 && <Recent dialog={dialog} business={business} />}
        </div>
        {dialogs.some((d) => d.messages.length > 0 && d.participants.length <= 2) && (
          <form
            id="analysis-settings"
            className={`panel grid gap-4 ${multiple ? 'lg:col-span-2' : 'lg:col-start-1 lg:row-start-1'}`}
            onSubmit={(e) => {
              e.preventDefault()
              audit()
            }}
          >
            {period}
            <button type="submit" className="action primary" disabled={!selection.size || busy}>
              {busy ? 'Считаем…' : 'Рассчитать локально'}
            </button>
            {!selection.size && (
              <p className="note">
                {ambiguous
                  ? 'Для расчёта выберите другой чат или исправьте настройки полей.'
                  : sender
                    ? 'Выберите чаты аккаунта или укажите, кто отвечает за бизнес хотя бы в одном чате.'
                    : 'Для расчёта укажите, кто отвечает за бизнес в чате.'}
              </p>
            )}
            {alert}
          </form>
        )}
      </div>
    </section>
  )
}

function Recent({ dialog, business }: { dialog: Dialog; business: string | null | undefined }) {
  const recent = dialog.messages.slice(-5)
  return (
    <>
      <h2 className="font-bold">Последние сообщения</h2>
      <ol className="mt-3 divide-y divide-slate-200 rounded-xl bg-white px-5">
        {recent.map((message) => (
          <li key={message.id} className="py-4 wrap-anywhere">
            <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm text-muted">
              <span className="font-bold">
                {dialog.participants.find((p) => p.id === message.senderId)?.name}
                {business !== undefined &&
                  (message.senderId === business ? ' · Бизнес' : ' · Клиент')}
              </span>
              <span>{new Date(message.timestamp).toLocaleString('ru')}</span>
            </div>
            <p className="max-h-40 overflow-auto whitespace-pre-wrap">{message.text}</p>
          </li>
        ))}
      </ol>
    </>
  )
}
