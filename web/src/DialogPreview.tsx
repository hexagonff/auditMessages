import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { summarizeDialog } from './analysis/dialog'
import type { Preview } from './import/preview.worker'

type Props = { preview: Preview; isDemo: boolean; onReset: () => void }

export function DialogPreview({ preview, isDemo, onReset }: Props) {
  const { participants, messages, skipped } = preview
  const [business, setBusiness] = useState<string | null | undefined>(isDemo ? 'user2' : undefined)
  const stats = business === undefined ? null : summarizeDialog(messages, business)
  const recent = messages.slice(-5)
  return (
    <section className="mx-auto max-w-2xl">
      <button type="button" className="link" onClick={onReset}>
        <ArrowLeft size={18} aria-hidden />
        Закрыть и очистить
      </button>
      {isDemo && <p className="mt-5 font-bold text-indigo-700">Демо на вымышленных данных</p>}
      <h1 className="mt-3 text-3xl font-extrabold wrap-anywhere">{preview.title}</h1>
      <p className="mt-2 text-muted">
        Текстовых сообщений — {messages.length}. Пропущено записей — {skipped}.
      </p>
      {messages.length === 0 ? (
        <p className="mt-8">В этом чате нет доступных текстовых сообщений. Выберите другой файл.</p>
      ) : (
        <>
          <fieldset className="my-7">
            <legend className="font-bold">Кто отвечает за бизнес?</legend>
            <div className="mt-3 flex flex-wrap gap-3">
              {participants.map(({ id, name }) => (
                <label key={id} className="action cursor-pointer has-checked:border-indigo-600">
                  <input
                    type="radio"
                    name="business"
                    checked={business === id}
                    onChange={() => setBusiness(id)}
                  />
                  <span className="wrap-anywhere">
                    {name}
                    {participants.every((p) => p.name === name) && participants.length > 1
                      ? ` · ${id}`
                      : ''}
                  </span>
                </label>
              ))}
              {participants.length === 1 && (
                <label className="action cursor-pointer">
                  <input
                    type="radio"
                    name="business"
                    checked={business === null}
                    onChange={() => setBusiness(null)}
                  />
                  Писал только клиент
                </label>
              )}
            </div>
          </fieldset>
          {stats && (
            <div role="status" className="mb-6 rounded-xl bg-indigo-50 p-4">
              <p className="font-bold">
                {stats.pending
                  ? 'В конце чата есть сообщения клиента без ответа'
                  : 'Последнее сообщение от бизнеса'}
              </p>
              <p className="mt-1 text-sm">
                От клиента — {stats.clientMessages}. От бизнеса — {stats.businessMessages}. В конце
                без ответа — {stats.pending}.
              </p>
              {skipped > 0 && (
                <p className="mt-2 text-sm">
                  Учитываем только прочитанные текстовые сообщения. Среди пропущенных записей могут
                  быть ответы.
                </p>
              )}
            </div>
          )}
          <h2 className="font-bold">Последние сообщения</h2>
          <ol className="mt-3 divide-y divide-slate-200 rounded-xl bg-white px-5">
            {recent.map((message, index) => (
              <li key={message.id} className="py-4 wrap-anywhere">
                <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm text-muted">
                  <span className="font-bold">
                    {participants.find((p) => p.id === message.senderId)?.name}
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
      )}
    </section>
  )
}
