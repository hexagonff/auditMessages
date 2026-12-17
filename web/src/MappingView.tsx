import { ArrowLeft, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { budget, type Mapping } from '../../shared/ai'
import type { Session } from './aiClient'
import { remember } from './cache'
import { DialogPreview } from './DialogPreview'
import type { Choice, ImportTask } from './import/jobs'
import type { Dataset } from './import/tables'

const labels = {
  text: 'Текст сообщения',
  sender: 'Отправитель или роль',
  time: 'Дата и время',
  chat: 'Номер диалога',
  id: 'Номер сообщения',
}
type Props = { choices: Choice[]; task: ImportTask; session: Session; onReset: () => void }

export function MappingView(props: Props) {
  const [index, setIndex] = useState(0)
  const choice = props.choices[index]
  if (!choice) return null
  return <Fields {...props} key={index} index={index} choice={choice} onSelect={setIndex} />
}

function Fields({
  task,
  session,
  choice,
  choices,
  index,
  onSelect,
  onReset,
}: Props & { choice: Choice; index: number; onSelect: (index: number) => void }) {
  const [rule, setRule] = useState(choice.rule)
  const [data, setData] = useState<Dataset>()
  const [reviewChat, setReviewChat] = useState(false)
  const chatSelect = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (reviewChat && !data) {
      chatSelect.current?.focus({ preventScroll: true })
      chatSelect.current?.scrollIntoView({ block: 'center' })
    }
  }, [reviewChat, data])
  const [consent, setConsent] = useState(false)
  const [pending, setPending] = useState<'ai' | 'apply'>()
  const busy = !!pending
  const [requested, setRequested] = useState(false)
  const [error, setError] = useState<{ ai: boolean; message: string }>()
  const [suggestionNote, setSuggestionNote] = useState('')
  const [saved, setSaved] = useState(true)
  async function submit(ai: boolean) {
    if (busy) return
    setPending(ai ? 'ai' : 'apply')
    setConsent(false)
    setError(undefined)
    try {
      if (ai) {
        if (!choice.sample || !consent) return
        setRequested(true)
        setSuggestionNote('')
        const suggestion = await session.map(choice.sample, consent)
        const checked = await task.run('check', { index, rule: suggestion })
        const same = (Object.keys(labels) as Array<keyof Mapping>).every(
          (field) => checked[field] === rule[field],
        )
        setRule(checked)
        setSuggestionNote(
          same
            ? 'ИИ предложил те же поля. При необходимости измените их вручную.'
            : 'ИИ предложил поля. Их можно изменить вручную.',
        )
      } else {
        const result = await task.run('apply', { index, rule })
        setSaved(await remember(choice.key, rule))
        setData(result)
        window.scrollTo(0, 0)
      }
    } catch (error) {
      setError({ ai, message: error instanceof Error ? error.message : 'Проверьте поля.' })
    } finally {
      setPending(undefined)
    }
  }
  if (data)
    return (
      <DialogPreview
        data={data}
        task={task}
        session={session}
        onReset={onReset}
        edit={(review) => {
          setReviewChat(review)
          setData(undefined)
        }}
        saved={saved}
      />
    )
  return (
    <section>
      <button type="button" className="link" onClick={onReset}>
        <ArrowLeft size={18} />
        Закрыть и очистить
      </button>
      <h1 className="title mt-5">Какие поля содержат сообщения?</h1>
      <p className="my-3 text-muted">
        {choice.saved && !requested
          ? 'Нашли сохранённые настройки. Проверьте поля по примерам из этого файла.'
          : 'Проверьте соответствие полей по примерам из файла.'}
      </p>
      {choices.length > 1 && (
        <label className="field mb-4">
          Таблица
          <select
            value={index}
            disabled={busy}
            onChange={(event) => onSelect(Number(event.target.value))}
          >
            {choices.map((option, i) => (
              <option key={option.key} value={i}>
                {option.name} · строк {option.total}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[1.3fr_1fr]">
        <section className="panel">
          <h2 className="mb-4 text-xl font-extrabold">Строк в таблице — {choice.total}</h2>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-100">
                <tr>
                  <th className="p-2">Поле</th>
                  {choice.rows.map((_, i) => (
                    <th key={String(i + 1)} className="p-2">
                      Строка {i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {choice.headers.map((header, i) => (
                  <tr key={header} className="border-b border-slate-100 align-top">
                    <th className="sticky left-0 min-w-24 max-w-40 bg-white p-2 wrap-anywhere">
                      {header}
                    </th>
                    {choice.rows.map((row, j) => (
                      <td key={String(j + 1)} className="min-w-40 p-2 wrap-anywhere text-muted">
                        {row[i] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {choice.sample ? (
            <div className="mt-6 border-t border-dashed border-slate-300 pt-5">
              <h2 className="font-bold">Подбор полей с ИИ</h2>
              <p className="note my-2">
                Cloudflare Workers AI получит подсказки из заголовков, вложенность полей, типы и
                схему повторов значений в {Math.min(5, choice.total)} строках с начала и конца
                таблицы. Содержимое ячеек останется здесь.
              </p>
              <p className="mb-3 text-sm font-semibold">
                {session.remaining || pending === 'ai'
                  ? `Осталось запросов — ${session.remaining} из ${budget}. Каждый подбор расходует один запрос из общего лимита.`
                  : 'Лимит запросов для этого файла исчерпан. Поля можно изменить вручную.'}
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={busy || !session.remaining}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                Разрешаю отправить описание полей для сопоставления
              </label>
              <button
                type="button"
                disabled={!consent || busy || !session.remaining}
                onClick={() => submit(true)}
                className="action mt-4"
              >
                <WandSparkles size={18} />
                {pending === 'ai'
                  ? 'Подбираем поля…'
                  : choice.saved || requested
                    ? 'Подобрать с ИИ заново'
                    : 'Подобрать с ИИ'}
              </button>
              {suggestionNote && (
                <p className="mt-3 text-sm font-semibold text-emerald-800" role="status">
                  {suggestionNote}
                </p>
              )}
              {error?.ai && (
                <p role="alert" className="mt-3 text-sm font-bold text-red-800">
                  {error.message}
                </p>
              )}
            </div>
          ) : (
            <p className="note mt-4">
              Для ИИ нужно от двух строк и до 32 столбцов. Выберите поля вручную.
            </p>
          )}
        </section>
        <section className="panel grid gap-3">
          {choice.sample && (
            <p className="note">
              ИИ может ошибиться при выборе полей. Сверьте их с примерами из файла.
            </p>
          )}
          {(Object.keys(labels) as Array<keyof Mapping>).map((field) => (
            <div key={field} className="field">
              <label htmlFor={`mapping-${field}`}>{labels[field]}</label>
              <select
                id={`mapping-${field}`}
                ref={field === 'chat' ? chatSelect : undefined}
                aria-describedby={field === 'chat' ? 'chat-hint' : undefined}
                className={
                  field === 'chat' && reviewChat
                    ? 'focus:outline-3 focus:outline-offset-2 focus:outline-indigo-600'
                    : undefined
                }
                value={rule[field]}
                disabled={busy}
                onChange={(e) => {
                  setRule({ ...rule, [field]: Number(e.target.value) })
                  setSuggestionNote('')
                  setError(undefined)
                }}
              >
                <option value={-1}>
                  {field === 'chat'
                    ? 'Один диалог'
                    : field === 'id'
                      ? 'По номеру строки'
                      : 'Выберите поле'}
                </option>
                {choice.headers.map((header, i) => (
                  <option key={header} value={i}>
                    {header}
                  </option>
                ))}
              </select>
              {field === 'chat' && (
                <p id="chat-hint" className="note font-normal">
                  {reviewChat && choice.headers.includes('↑.thread_path')
                    ? 'Выберите «↑.thread_path», если путь одинаков для обоих участников и у каждого чата свой.'
                    : 'У каждого чата должен быть свой номер, общий для клиента и бизнеса.'}
                </p>
              )}
            </div>
          ))}
          <p className="note">
            {choice.headers.some((key) => key.startsWith('↑.')) &&
              'Поля со знаком ↑ относятся к родительской записи. '}
            Правило сохранится в этом браузере.
          </p>
          <button
            type="button"
            className="action primary"
            disabled={busy}
            onClick={() => submit(false)}
          >
            {pending === 'apply' ? 'Проверяем…' : 'Проверить диалоги'}
          </button>
        </section>
      </div>
      {error && !error.ai && (
        <p role="alert" className="mt-4 font-bold text-red-800">
          {error.message}
        </p>
      )}
    </section>
  )
}
