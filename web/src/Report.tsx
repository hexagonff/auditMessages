import { ArrowLeft, ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { batchSize, fragmentSize, messageLength } from '../../shared/ai'
import { batches, type Session } from './aiClient'
import { categories, type Finding, isRisk, type Selection } from './analysis/audit'
import { remember } from './cache'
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
  const { demo } = session
  const [results, setResults] = useState(initial)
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

  const { candidates, queue, tooLong, plan } = useMemo(() => {
    const tooLong = results.filter((item) => item.tooLong)
    const candidates = results.filter((item) => !item.tooLong && item.priority > 0)
    const queue = candidates.filter((item) => !item.decision)
    return { candidates, queue, tooLong, plan: batches(queue, session.remaining) }
  }, [results, session.remaining])
  const checked = candidates.length - queue.length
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
    let saved = true
    let skippedResults = 0
    try {
      for (const [i, batch] of requests.entries()) {
        if (stopped.current) break
        setProgress({ current: i + 1, total: requests.length })
        const decisions = demo
          ? (await import('./import/demoAudit')).demoResults(batch, dialogs)
          : await session.analyzeBatch(
              batch.map((row) => row.fragment),
              consent,
            )
        if (stopped.current) break
        skippedResults += batch.length - decisions.size
        const updates = new Map<number, Finding>()
        const writes = []
        for (const [position, decision] of decisions) {
          const row = batch[position]
          if (!row) continue
          updates.set(row.index, { ...row, decision })
          if (!demo) writes.push(remember(row.key, decision))
        }
        setResults((previous) => previous.map((f) => updates.get(f.index) ?? f))
        if ((await Promise.all(writes)).includes(false)) saved = false
      }
      if (!stopped.current)
        setNotice(
          [
            skippedResults
              ? demo
                ? `Диалогов без подходящего примера — ${skippedResults}. Проверьте поля и убедитесь, что за бизнес отвечает «Цветочная».`
                : `Диалогов без подтверждённой оценки — ${skippedResults}. Автоматически повторять запросы не будем.`
              : '',
            saved ? '' : 'Не все оценки удалось сохранить. Они доступны до закрытия.',
          ]
            .filter(Boolean)
            .join(' '),
        )
    } catch (error) {
      if (!stopped.current) setNotice(error instanceof Error ? error.message : 'ИИ недоступен.')
    } finally {
      setProgress(undefined)
    }
  }
  const metrics = [
    {
      label: 'Обращения',
      value: results.reduce((n, f) => n + f.requests, 0),
      rows: results.filter((f) => f.requests),
    },
    {
      label: 'Без ответа',
      value: results.filter((f) => f.pending).length,
      rows: results.filter((f) => f.pending),
    },
    {
      label: 'Средний ответ',
      value: mean === null ? '—' : `${mean} мин`,
      rows: results.filter((f) => f.waits.length),
    },
    { label: 'Возможные отказы', value: risk.length, rows: risk },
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
      <h1 className="title mt-5">Разбор переписок</h1>
      <p className="note my-3">
        Диалогов за период — {results.length} из {selection.size}. Последовательные сообщения
        клиента до ответа считаем одним обращением.
      </p>
      {skipped > 0 && (
        <p className="mb-3 text-amber-900">
          Пропущено записей — {skipped}. Среди них могут быть ответы.
        </p>
      )}
      {!results.length ? (
        <p className="panel">В выбранном периоде нет сообщений. Измените даты в настройках.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-ink px-4 py-6 text-white sm:px-7 md:grid-cols-4">
            {metrics.map(({ label, value, rows }) => (
              <button
                type="button"
                key={label}
                disabled={!rows.length}
                onClick={() => show(rows)}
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
          <div className="mt-6 grid items-start gap-5 lg:grid-cols-[1.05fr_1fr]">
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
                Учитываем не более одного явного отказа на диалог с уверенностью от 80%. Молчание и
                неизвестный исход исключаем.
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
            <section className="panel">
              <h2 className="text-xl font-extrabold">Проверка с ИИ</h2>
              <p role="status" className="mt-2 font-semibold">
                {!candidates.length
                  ? 'Нет диалогов для проверки.'
                  : `${queue.length ? 'Частичный анализ' : 'Проверено'} · ${checked} из ${candidates.length} отобранных диалогов`}
              </p>
              <p className="note mt-2">
                Отбираем по признакам отказа, сообщениям без ответа и ожиданию от часа в рабочее
                время. Другие причины можно пропустить.
              </p>
              {tooLong.length > 0 && (
                <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                  <p>
                    Чаты длиннее {fragmentSize} сообщений учитываем только в локальных расчётах.
                    Лимит действует на всю переписку в файле.
                  </p>
                  <button
                    type="button"
                    className="mt-2 font-bold underline underline-offset-2"
                    onClick={() => show(tooLong)}
                  >
                    Показать длинные диалоги · {tooLong.length}
                  </button>
                </div>
              )}
              {results.some((r) => r.cached) && (
                <p className="mt-2 text-sm text-emerald-800">
                  Восстановлено из кеша — {results.filter((r) => r.cached).length}
                </p>
              )}
              {queue.length > 0 &&
                !busy &&
                (session.remaining > 0 ? (
                  <>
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
                      {demo ? 'Запросов для такого объёма' : 'Запросов к ИИ'} — {requests.length} из{' '}
                      {session.remaining}
                    </p>
                    {demo ? (
                      <p className="note mt-3">
                        В демо покажем примеры оценок выбранных чатов. Данные останутся в браузере,
                        запросы не спишутся.
                      </p>
                    ) : (
                      <p className="note mt-3">
                        Для оценки исходов и причин отказа Cloudflare Workers AI получит все
                        сообщения за выбранный период из показанных чатов с ролями и временными
                        номерами. До {messageLength} символов из каждой реплики. Лимит —{' '}
                        {fragmentSize} сообщений на чат и до {batchSize} чатов на запрос в
                        зависимости от объёма текста. Проверьте фрагменты — автоматическая обработка
                        может пропустить имена и контакты. Оценки сохраняются в браузере.
                      </p>
                    )}
                    <details className="my-3 text-sm">
                      <summary>
                        {demo ? 'Проверить фрагменты' : 'Проверить отправляемые фрагменты'}
                      </summary>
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
                      {demo
                        ? 'Использовать показанные фрагменты для пробного анализа'
                        : 'Разрешаю отправить показанные фрагменты для анализа'}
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
                    Лимит запросов исчерпан. Локальные показатели сохранены.
                  </p>
                ))}
              {progress && (
                <>
                  <p role="status" className="mt-4 font-bold">
                    Запрос {progress.current} из {progress.total}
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
  const ids = new Set([...row.anchors, ...row.ids])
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
        <span className="min-w-0 wrap-anywhere">
          <b>{dialog.title}</b>
          <span className="note block">
            {row.tooLong && `Сообщений — ${dialog.messages.length} · `}
            Обращений — {row.requests} · {row.pending ? 'Без ответа' : 'Без пропусков в конце'}
            {row.waits.some((n) => n >= 60) ? ' · Долгий ответ' : ''}
          </span>
          {row.tooLong && (
            <span className="mt-1 block text-sm font-bold text-amber-900">
              Не удалось разобрать — слишком длинный диалог.
            </span>
          )}
        </span>
        {!row.tooLong && (
          <span className="ml-auto max-w-[44%] text-right text-sm font-bold wrap-anywhere">
            {isRisk(row) ? decision?.category : outcome(row)}
          </span>
        )}
        <ChevronDown size={18} className={open ? 'shrink-0 rotate-180' : 'shrink-0'} />
      </button>
      {open && (
        <div className="mt-4 wrap-anywhere">
          {decision && (
            <div className="mb-3 rounded-lg bg-orange-50 p-4">
              <b>
                {outcome(row)} · {Math.round(decision.confidence * 100)}%
              </b>
              <p>
                {decision.intent}. {decision.reason}
              </p>
            </div>
          )}
          <p className="note">
            Опорные сообщения за период.{' '}
            {row.waits.length > 0 && `Время ответа в рабочих минутах — ${row.waits.join(', ')}.`}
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
