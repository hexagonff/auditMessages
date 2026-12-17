import { ArrowLeft, Check, ChevronLeft, ChevronRight, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Session } from './aiClient'
import { defaults, type Finding, type Selection } from './analysis/audit'
import { commonSenders, summarizeDialog } from './analysis/dialog'
import type { ImportTask } from './import/jobs'
import type { Dataset, Dialog } from './import/tables'
import { Report } from './Report'

type Props = {
  data: Dataset
  isDemo: boolean
  onReset: () => void
  task: ImportTask
  session: Session
  edit?: () => void | Promise<void>
  saved?: boolean
}

export function DialogPreview({ data, isDemo, onReset, task, session, edit, saved }: Props) {
  const { dialogs, skipped, telegram } = data
  const [index, setIndex] = useState(0)
  const [page, setPage] = useState(0)
  const [selection, setSelection] = useState<Selection>(() =>
    isDemo ? new Map(dialogs.map((_, i) => [i, 'user2'])) : new Map(),
  )
  const [settings, setSettings] = useState(defaults)
  const [findings, setFindings] = useState<Finding[]>()
  const [error, setError] = useState('')
  const [editError, setEditError] = useState('')
  const [busy, setBusy] = useState(false)
  const senders = useMemo(
    () => (isDemo || dialogs.length < 2 ? [] : commonSenders(dialogs, telegram?.ownerId)),
    [dialogs, isDemo, telegram],
  )
  const [senderIndex, setSenderIndex] = useState(0)
  const sender = senders[senderIndex]
  const assigned = sender?.indices.every((i) => selection.get(i) === sender.id)
  const dialog = dialogs[index]
  const business = selection.get(index)
  if (!dialog) return null
  const multiple = dialogs.length > 1
  const size = 10
  const count = dialog.messages.length
  function select(role: string | null | undefined) {
    const next = new Map(selection)
    if (role === undefined) next.delete(index)
    else next.set(index, role)
    setSelection(next)
  }
  function assignBusiness() {
    if (!sender) return
    const next = new Map(selection)
    for (const i of sender.indices) next.set(i, sender.id)
    setSelection(next)
  }
  async function editFields() {
    if (!edit || busy) return
    setBusy(true)
    setEditError('')
    try {
      await edit()
      window.scrollTo(0, 0)
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Не удалось открыть поля.')
    } finally {
      setBusy(false)
    }
  }
  async function audit() {
    setBusy(true)
    setError('')
    try {
      if (
        settings.open >= settings.close ||
        (settings.from && settings.to && settings.from > settings.to)
      )
        throw new Error('Проверьте границы периода и рабочего дня.')
      setFindings(await task.run('audit', { selection, settings }))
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
        demo={isDemo}
        skipped={skipped}
        back={() => setFindings(undefined)}
        onReset={onReset}
      />
    )
  return (
    <section>
      <div className="flex flex-wrap justify-between gap-3">
        <button type="button" className="link" onClick={onReset}>
          <ArrowLeft size={18} aria-hidden />
          Закрыть и очистить
        </button>
        {edit && (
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
      {isDemo && <p className="mt-5 font-bold text-indigo-700">Демо на вымышленных данных</p>}
      <h1 className="title mt-4 wrap-anywhere">
        {multiple ? 'Выберите рабочие диалоги' : dialog.title}
      </h1>
      <p className="mt-2 mb-5 text-muted" aria-live="polite">
        {telegram &&
          multiple &&
          `Telegram · Сообщений — ${dialogs.reduce((n, d) => n + d.messages.length, 0)}. `}
        {multiple
          ? `Выбрано ${selection.size} из ${dialogs.length}`
          : `Текстовых сообщений — ${count}`}
        . Пропущено записей — {skipped}.
      </p>
      {telegram && telegram.skippedChats > 0 && (
        <p className="mb-4 text-amber-900">
          Пропущено чатов — {telegram.skippedChats}. Учитываем только уникальные личные диалоги с
          текстовыми сообщениями и не более чем двумя участниками.
        </p>
      )}
      {skipped > 0 && (
        <p className="mb-4 text-amber-900">
          Среди пропусков могут быть ответы. Учитываем только прочитанные текстовые сообщения.
        </p>
      )}
      {saved === false && (
        <p className="mb-3 text-amber-900">Не удалось сохранить правило в браузере.</p>
      )}
      {sender && (
        <section className="mb-6 grid items-center gap-4 rounded-2xl bg-indigo-50 p-5 sm:px-7 md:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-extrabold">
              <UsersRound size={20} className="shrink-0" aria-hidden />
              Общий аккаунт бизнеса
            </h2>
            {senders.length > 1 && (
              <select
                className="select mt-3 max-w-md"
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
            )}
            <p className="mt-2 wrap-anywhere">
              {senders.length === 1 && <strong>{sender.name} </strong>}
              {sender.id === telegram?.ownerId &&
                senders.length === 1 &&
                '(владелец выгрузки Telegram) '}
              {senders.length === 1 ? 'участвует' : 'Аккаунт участвует'} в {sender.indices.length}{' '}
              из {dialogs.length} чатов.
            </p>
            <p className="note mt-1">
              Проверьте, что чаты рабочие. Личные можно исключить из списка.
            </p>
          </div>
          {assigned ? (
            <a href="#analysis-settings" className="action primary">
              Перейти к расчёту
            </a>
          ) : (
            <button
              type="button"
              className="action primary"
              disabled={busy}
              onClick={assignBusiness}
            >
              {sender.indices.length === dialogs.length
                ? 'Назначить во всех чатах'
                : `Назначить в чатах · ${sender.indices.length}`}
            </button>
          )}
        </section>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.6fr]">
        {multiple && (
          <aside className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-extrabold">Диалоги</h2>
              {selection.size > 0 && !isDemo && (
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
          ) : dialog.participants.length > 2 ? (
            <p role="alert">
              Больше двух участников. Выберите столбец с ролью вместо имени отправителя или уточните
              номер диалога.
            </p>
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
        {dialogs.some((d) => d.messages.length > 0) && (
          <form
            id="analysis-settings"
            className={`panel grid gap-4 ${multiple ? 'lg:col-span-2' : 'lg:col-start-1 lg:row-start-1'}`}
            onSubmit={(e) => {
              e.preventDefault()
              audit()
            }}
          >
            <h2 className="text-xl font-extrabold">Параметры анализа</h2>
            <div className={`grid grid-cols-2 gap-3 ${multiple ? 'md:grid-cols-4' : ''}`}>
              {(['from', 'to', 'open', 'close'] as const).map((key, i) => (
                <label className="field" key={key}>
                  {['С даты', 'По дату', 'Начало дня', 'Конец дня'][i]}
                  <input
                    type={i < 2 ? 'date' : 'time'}
                    value={settings[key]}
                    disabled={busy}
                    required={i >= 2}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            <p className="note">
              Оставьте даты пустыми для всего периода. Рабочие часы применяются каждый день по
              местному времени.
            </p>
            <button type="submit" className="action primary" disabled={!selection.size || busy}>
              {busy ? 'Считаем…' : 'Рассчитать локально'}
            </button>
            {!selection.size && (
              <p className="note">
                {sender
                  ? 'Назначьте общий аккаунт или выберите сторону бизнеса хотя бы в одном чате.'
                  : 'Для расчёта укажите, кто отвечает за бизнес в чате.'}
              </p>
            )}
            {error && (
              <p role="alert" className="text-red-800">
                {error}
              </p>
            )}
          </form>
        )}
      </div>
    </section>
  )
}

function Recent({ dialog, business }: { dialog: Dialog; business: string | null | undefined }) {
  const stats = business === undefined ? null : summarizeDialog(dialog.messages, business)
  const recent = dialog.messages.slice(-5)
  return (
    <>
      {stats && (
        <div role="status" className="mb-5 rounded-xl bg-indigo-50 p-4">
          <p className="font-bold">
            {stats.pending
              ? 'В конце чата есть сообщения клиента без ответа'
              : 'Последнее сообщение от бизнеса'}
          </p>
          <p className="mt-1 text-sm">
            От клиента — {stats.clientMessages}. От бизнеса — {stats.businessMessages}. В конце без
            ответа — {stats.pending}.
          </p>
        </div>
      )}
      <h2 className="font-bold">Последние сообщения</h2>
      <ol className="mt-3 divide-y divide-slate-200 rounded-xl bg-white px-5">
        {recent.map((message, index) => (
          <li key={message.id} className="py-4 wrap-anywhere">
            <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm text-muted">
              <span className="font-bold">
                {dialog.participants.find((p) => p.id === message.senderId)?.name}
                {stats && (message.senderId === business ? ' · Бизнес' : ' · Клиент')}
              </span>
              <span>{new Date(message.timestamp).toLocaleString('ru')}</span>
            </div>
            <p className="max-h-40 overflow-auto whitespace-pre-wrap">{message.text}</p>
            {stats && index >= recent.length - stats.pending && (
              <span className="text-sm font-bold text-orange-800">Без ответа</span>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}
