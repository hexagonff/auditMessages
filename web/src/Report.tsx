import { ArrowLeft, ChevronDown, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { batchSize, fragmentSize, messageLength } from '../../shared/ai'
import { batches, type Session } from './aiClient'
import { categories, type Finding, isRisk, type Selection } from './analysis/audit'
import type { Dialog } from './import/tables'

type Props = {
  initial: Finding[]
  dialogs: Dialog[]
  selection: Selection
  session: Session
  skipped: number
  back: () => void
  onReset: () => void
}

function outcome(f: Finding) {
  if (!f.decision) return 'Без оценки ИИ'
  if (isRisk(f)) return 'Возможный отказ'
  return f.decision.outcome === 'won' ? 'Покупка' : 'Исход неясен'
}

export function Report({ initial, dialogs, selection, session, skipped, back, onReset }: Props) {
  const baseline = useMemo(() => initial.filter((item) => !item.tooLong), [initial])
  const [results, setResults] = useState(baseline)
  const [rerun, setRerun] = useState(false)
  const tooLong = initial.filter((item) => item.tooLong)
  const [ticket, setTicket] = useState('')
  const [filter, setFilter] = useState<number[]>()
  const [limit, setLimit] = useState(session.remaining * batchSize)
  const [progress, setProgress] = useState<{ current: number; total: number }>()
  const busy = !!progress
  const [notice, setNotice] = useState('')
  const [consent, setConsent] = useState(false)
  const [page, setPage] = useState(0)
  const stopped = useRef(false)
  const list = useRef<HTMLElement>(null)
  useEffect(
    () => () => {
      stopped.current = true
      session.cancel()
    },
    [session],
  )

  const pending = useMemo(() => results.filter((item) => !item.decision), [results])
  const queue = rerun ? baseline : pending
  const plan = useMemo(() => batches(queue, session.remaining), [queue, session.remaining])
  const checked = results.length - pending.length
  const requests: Finding[][] = []
  let available = 0
  for (const batch of plan) {
    if (available < limit) requests.push(batch.slice(0, limit - available))
    available += batch.length
  }
  const selected = requests.flat()
  const groups = categories(results)
  const risk = results.filter(isRisk)
  const waits = results.flatMap((item) => item.waits)
  const mean = waits.length ? Math.round(waits.reduce((sum, n) => sum + n, 0) / waits.length) : null
  const matches = new Set(filter)
  const visible = filter ? results.filter((row) => matches.has(row.index)) : results

  function show(items?: Finding[]) {
    setFilter(items?.map((row) => row.index))
    setPage(0)
    list.current?.scrollIntoView()
  }
  async function classify() {
    if (!consent || busy || !requests.length) return
    stopped.current = false
    setConsent(false)
    setNotice('')
    let skippedResults = 0
    try {
      for (const [i, batch] of requests.entries()) {
        if (stopped.current) break
        setProgress({ current: i + 1, total: requests.length })
        const decisions = await session.analyzeBatch(
          batch.map((row) => row.fragment),
          consent,
        )
        if (stopped.current) break
        skippedResults += batch.length - decisions.size
        const updates = new Map<number, Finding>()
        for (const [position, decision] of decisions) {
          const row = batch[position]
          if (!row) continue
          updates.set(row.index, { ...row, decision })
        }
        // Сохраняем предыдущий отчёт до первого успешного ответа новой проверки.
        const replace = rerun && i === 0
        if (replace) {
          setFilter(undefined)
          setPage(0)
          setRerun(false)
        }
        setResults((previous) =>
          (replace ? baseline : previous).map((f) => updates.get(f.index) ?? f),
        )
      }
      if (!stopped.current && skippedResults)
        setNotice(
          `Диалогов без подтверждённой оценки — ${skippedResults}. Автоматически повторять запросы не будем.`,
        )
    } catch (error) {
      if (!stopped.current) setNotice(error instanceof Error ? error.message : 'ИИ недоступен.')
    } finally {
      setProgress(undefined)
    }
  }
  const metrics = [
    { label: 'Диалоги', value: results.length, rows: results },
    {
      label: 'Среднее время ответа',
      value: mean === null ? '—' : `${mean} мин`,
      rows: results.filter((f) => f.waits.length),
    },
  ]
  return (
    <section>
      <div className="flex flex-wrap justify-between gap-3">
        <button type="button" className="link" disabled={busy} onClick={back}>
          <ArrowLeft size={18} />К настройкам
        </button>
        <button type="button" className="link" onClick={onReset}>
          Закрыть и очистить
        </button>
      </div>
      <h1 className="title mt-5 mb-4">Разбор переписок</h1>
      {initial.length > 0 && initial.length < selection.size && (
        <p className="note mb-3">
          Диалогов за пределами выбранного периода — {selection.size - initial.length}.
        </p>
      )}
      {skipped > 0 && (
        <p className="mb-3 text-amber-900">
          Пропущено записей — {skipped}. Среди них могут быть ответы.
        </p>
      )}
      {tooLong.length > 0 && (
        <div
          role="status"
          className="mb-4 flex items-start gap-3 rounded-xl bg-amber-50 p-4 text-amber-950"
        >
          <TriangleAlert className="mt-0.5 shrink-0" size={20} aria-hidden />
          <div className="min-w-0">
            <p className="font-bold">
              {tooLong.length === 1
                ? 'Слишком длинный диалог'
                : `Слишком длинные диалоги · ${tooLong.length}`}
            </p>
            <p className="mt-1 text-sm">
              Если в чате больше {fragmentSize} сообщений за весь период выгрузки, мы исключаем его
              из расчётов и проверки с ИИ.
            </p>
            <details className="mt-2 text-sm">
              <summary className="font-bold">Что пропустили</summary>
              <ul className="mt-2 max-h-56 space-y-1 overflow-auto wrap-anywhere">
                {tooLong.map(({ index }) => (
                  <li key={index}>
                    {dialogs[index]?.title} · {dialogs[index]?.messages.length} сообщ.
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      )}
      {!initial.length ? (
        <p className="panel">В выбранном периоде нет сообщений. Измените даты в настройках.</p>
      ) : (
        <div className="grid grid-cols-2 items-start gap-3 rounded-2xl bg-ink px-4 py-6 text-white sm:px-7">
          {metrics.map(({ label, value, rows }) => (
            <button
              type="button"
              key={label}
              disabled={!rows.length}
              onClick={() => show(rows === results ? undefined : rows)}
              className="group text-left"
            >
              <strong className="block text-2xl font-extrabold tabular-nums sm:text-3xl">
                {value}
              </strong>
              <span className="text-sm text-slate-200 group-enabled:group-hover:underline">
                {label}
              </span>
            </button>
          ))}
        </div>
      )}
      {results.length > 0 && (
        <>
          <div
            className={checked ? 'mt-6 grid items-start gap-5 lg:grid-cols-[1.05fr_1fr]' : 'mt-6'}
          >
            {checked > 0 && (
              <section className="panel">
                <h2 className="text-xl font-extrabold">Причины отказов</h2>
                {groups.length === 0 && (
                  <p className="my-4 text-muted">Пока нет отказов с достаточным подтверждением.</p>
                )}
                {groups.map((group) => {
                  const name = group[0]?.decision?.category
                  return (
                    <button
                      key={name}
                      type="button"
                      className="my-4 block w-full text-left"
                      onClick={() => show(group)}
                    >
                      <span className="mb-2 flex justify-between gap-3 font-bold wrap-anywhere">
                        <span>{name}</span>
                        {group.length}
                      </span>
                      <span className="block h-2 rounded-full bg-slate-100">
                        <span
                          className="block h-full rounded-full bg-accent"
                          style={{ width: `${(100 * group.length) / risk.length}%` }}
                        />
                      </span>
                    </button>
                  )
                })}
                <p className="note">
                  Учитываем не более одного явного отказа на диалог с уверенностью от 80%. Молчание
                  и неизвестный исход исключаем.
                </p>
                <label className="field mt-5 border-t border-dashed border-slate-300 pt-5">
                  Средний чек, ₽
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Необязательно"
                    value={ticket}
                    onChange={(e) => setTicket(e.target.value)}
                  />
                </label>
                {Number(ticket) > 0 && Number.isFinite(Number(ticket) * risk.length) && (
                  <p className="mt-3 font-bold">
                    Верхняя оценка выручки под риском —{' '}
                    {(Number(ticket) * risk.length).toLocaleString('ru-RU', {
                      maximumFractionDigits: 2,
                    })}{' '}
                    ₽
                  </p>
                )}
              </section>
            )}
            <section className="panel">
              <h2 className="text-xl font-extrabold">Проверка с ИИ</h2>
              {checked > 0 && (
                <p role="status" className="mt-2 font-semibold">
                  {pending.length > 0 && 'Частичный анализ · '}
                  Проверено диалогов — {checked} из {results.length}
                </p>
              )}
              {checked > 0 && !busy && session.remaining > 0 && (
                <button
                  type="button"
                  className="link mt-3 underline"
                  onClick={() => {
                    setRerun(!rerun)
                    setConsent(false)
                    setNotice('')
                    setLimit(session.remaining * batchSize)
                  }}
                >
                  {rerun ? 'Отменить повторный разбор' : 'Разобрать заново'}
                </button>
              )}
              {!busy &&
                (queue.length > 0 || !session.remaining) &&
                (session.remaining > 0 ? (
                  <>
                    {rerun && (
                      <p className="note mt-3">
                        После первого ответа ИИ все прежние оценки будут сброшены. Повторный разбор
                        расходует лимит запросов.
                      </p>
                    )}
                    <label className="field mt-4">
                      Сколько диалогов проверить
                      <select
                        value={selected.length}
                        onChange={(e) => {
                          setLimit(Number(e.target.value))
                          setConsent(false)
                        }}
                      >
                        {Array.from({ length: available }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {n} из {queue.length}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="mt-3 font-bold">
                      Запросов к ИИ — {requests.length} из {session.remaining}
                    </p>
                    {available < queue.length && (
                      <p className="mt-2 text-sm text-amber-900">
                        В оставшийся лимит запросов помещается {available} из {queue.length}{' '}
                        диалогов.
                      </p>
                    )}
                    <p className="note mt-3">
                      Для оценки исходов и причин отказа Cloudflare Workers AI получит все сообщения
                      за выбранный период из показанных чатов с ролями и временными номерами. До{' '}
                      {messageLength} символов из каждой реплики. Лимит — {fragmentSize} сообщений
                      на чат и до {batchSize} чатов на запрос в зависимости от объёма текста.
                      Проверьте фрагменты — автоматическая обработка может пропустить имена и
                      контакты. Оценки доступны только в этом отчёте.
                    </p>
                    <details className="my-3 text-sm">
                      <summary>Проверить отправляемые фрагменты</summary>
                      <div className="max-h-72 overflow-auto">
                        {selected.map((row) => (
                          <div
                            key={row.index}
                            className="my-3 border-l-2 border-orange-400 pl-3 wrap-anywhere"
                          >
                            <p className="font-bold">
                              {dialogs[row.index]?.title} (название остаётся здесь)
                            </p>
                            {row.fragment.map((item) => (
                              <p key={item.id} className="mt-1 whitespace-pre-wrap">
                                {item.id}. {item.role === 'client' ? 'Клиент' : 'Бизнес'} —{' '}
                                {item.text}
                              </p>
                            ))}
                          </div>
                        ))}
                      </div>
                    </details>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                      />
                      Разрешаю отправить показанные фрагменты для анализа
                    </label>
                    <button
                      type="button"
                      className="action primary mt-4"
                      disabled={!consent}
                      onClick={classify}
                    >
                      Разобрать с ИИ · {selected.length}
                    </button>
                  </>
                ) : (
                  <p className="mt-3 text-amber-900">
                    Лимит запросов для этой загрузки исчерпан. Для нового разбора загрузите файл ещё
                    раз.
                  </p>
                ))}
              {progress && (
                <>
                  <p role="status" className="mt-4 flex items-center gap-3 font-bold">
                    Запрос {progress.current} из {progress.total}
                    <span aria-hidden="true" className="inline-flex gap-1">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className="size-2 rounded-full bg-accent motion-safe:animate-bounce"
                          style={{ animationDelay: `${i * 150}ms` }}
                        />
                      ))}
                    </span>
                  </p>
                  <button
                    type="button"
                    className="action mt-4"
                    onClick={() => {
                      stopped.current = true
                      session.cancel()
                      setNotice('Проверка остановлена.')
                    }}
                  >
                    Остановить проверку
                  </button>
                </>
              )}
              {notice && (
                <p role="alert" className="mt-3 font-bold text-amber-900">
                  {notice}
                </p>
              )}
            </section>
          </div>
          <section ref={list} className="panel mt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold">Диалоги · {visible.length}</h2>
              {filter && (
                <button type="button" className="link underline" onClick={() => show()}>
                  Показать все
                </button>
              )}
            </div>
            {visible.slice(page * 20, page * 20 + 20).map((row) => {
              const dialog = dialogs[row.index]
              return (
                dialog && (
                  <Evidence
                    key={row.index}
                    row={row}
                    dialog={dialog}
                    business={selection.get(row.index)}
                  />
                )
              )
            })}
            {visible.length > 20 && (
              <div className="flex gap-3">
                <button
                  type="button"
                  className="action"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  Назад
                </button>
                <button
                  type="button"
                  className="action"
                  disabled={(page + 1) * 20 >= visible.length}
                  onClick={() => setPage(page + 1)}
                >
                  Дальше
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  )
}

function Evidence({
  row,
  dialog,
  business,
}: {
  row: Finding
  dialog: Dialog
  business: string | null | undefined
}) {
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const { decision } = row
  const highlight = new Set(decision?.evidence.map((id) => row.ids[id - 1]))
  const ids = new Set(row.ids)
  const messages = open ? dialog.messages.filter((m) => ids.has(m.id)) : []
  const showAll = more || messages.slice(0, -12).some((m) => highlight.has(m.id))
  return (
    <div className="border-t border-slate-200 py-4">
      <button
        className="flex w-full items-center justify-between gap-3 text-left"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <b className="min-w-0 wrap-anywhere">{dialog.title}</b>
        {decision && (
          <span className="ml-auto max-w-[44%] text-right text-sm font-bold wrap-anywhere">
            {isRisk(row) ? decision.category : outcome(row)}
          </span>
        )}
        <ChevronDown size={18} className={open ? 'shrink-0 rotate-180' : 'shrink-0'} />
      </button>
      {open && (
        <div className="mt-4 wrap-anywhere">
          {decision && (
            <div className="mb-3 rounded-lg bg-orange-50 p-4">
              <b>{outcome(row)}</b>
              <p>
                {decision.intent}. {decision.reason}
              </p>
            </div>
          )}
          <p className="note">
            Сообщения за период.{' '}
            {row.waits.length > 0 && `Время ответа в минутах — ${row.waits.join(', ')}.`}
          </p>
          {!showAll && messages.length > 12 && (
            <button type="button" className="link my-2 underline" onClick={() => setMore(true)}>
              Показать предыдущие сообщения
            </button>
          )}
          {(showAll ? messages : messages.slice(-12)).map((m) => (
            <div key={m.id} className="my-3">
              <p className="note">
                {m.senderId === business ? 'Бизнес' : 'Клиент'} ·{' '}
                {new Date(m.timestamp).toLocaleString('ru')}
              </p>
              <p
                className={
                  highlight.has(m.id) ? 'bg-amber-100 whitespace-pre-wrap' : 'whitespace-pre-wrap'
                }
              >
                {m.text}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
