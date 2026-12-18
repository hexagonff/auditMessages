import { type Mapping, mappingSchema, type Sample, validColumns } from '../../../shared/ai'
import { messageSchema } from '../../../shared/message'
import type { Dataset, Dialog, Table } from './tables'

export function timestamp(raw: string, excel = false) {
  const value = raw.trim()
  if (/^\d{9,10}$/.test(value)) return Number(value) * 1000
  if (/^\d{12,13}$/.test(value)) return Number(value)
  if (excel && /^\d{5}(\.\d+)?$/.test(value)) {
    const d = new Date(Math.round((Number(value) - 25569) * 86400000))
    return new Date(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
    ).getTime()
  }
  const normalized = value.replace(/^(\d\d)\.(\d\d)\.(\d{4})/, '$3-$2-$1').replace(' ', 'T')
  const match = normalized.match(
    /^(\d{4})-(\d\d)-(\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/,
  )
  if (
    !match ||
    Number(match[3]) > new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate()
  )
    return NaN
  return Date.parse(normalized.length === 10 ? `${normalized}T00:00` : normalized)
}

export function guess(headers: string[]): Mapping {
  const keys = headers.map((key) => key.toLowerCase().replace(/[\s_.-]/g, ''))
  function find(...choices: string[]) {
    for (const word of choices) {
      const index = keys.indexOf(word)
      if (index !== -1) return index
    }
    return -1
  }
  return {
    text: find(
      'text',
      'body',
      'content',
      'messagetext',
      'message',
      'текст',
      'сообщение',
      'текстсообщения',
    ),
    sender: find(
      'senderrole',
      'role',
      'роль',
      'authorid',
      'senderid',
      'fromid',
      'author',
      'sender',
      'sendername',
      'from',
      'отправитель',
      'автор',
      'user',
    ),
    time: find(
      'timestamp',
      'timestampms',
      'dateunixtime',
      'datetime',
      'date',
      'createdat',
      'sentat',
      'time',
      'дата',
      'время',
      'датавремя',
      'датаивремя',
    ),
    chat: find(
      'chatid',
      'threadid',
      'conversationid',
      'dialogid',
      'ticketid',
      'чат',
      'диалог',
      'chat',
      'thread',
      '↑id',
      '↑chatid',
    ),
    id: find('messageid', 'id', 'msgid', 'идсообщения'),
  }
}

const hints = new Set(
  'id message msg body content text value actor user sender role from author time date timestamp created sent at unix ts chat conversation dialog contact thread ticket key client customer business agent manager code event payload description data log datetime operator name type direction channel room case request order posted by запись текст сообщение сообщения отправитель роль клиент автор тип дата время код номер чат диалог создания'.split(
    ' ',
  ),
)
// Первые строки нередко относятся только к одному чату.
function sampleRows(rows: string[][], limit: number) {
  if (rows.length <= limit) return rows
  return [...rows.slice(0, Math.ceil(limit / 2)), ...rows.slice(-Math.floor(limit / 2))]
}

export function describe(table: Table): Sample {
  const rows = sampleRows(table.rows, 5)
  return table.headers.map((header, i) => {
    const values = rows.map((row) => row[i]?.trim() ?? '')
    return {
      hint: header
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter((word) => hints.has(word))
        .join(' ')
        .slice(0, 48),
      types: values.map((value) => {
        if (!value) return 'empty'
        if (Number.isFinite(timestamp(value, table.excel)))
          return /^\d{9,}$/.test(value) ? 'unix' : 'date'
        if (
          /^(client|business|customer|agent|manager|клиент|менеджер|оператор|бизнес)$/i.test(value)
        )
          return 'role'
        if (/^\d+$/.test(value)) return 'number'
        return value.length > 22 || value.includes(' ') ? 'text' : 'short'
      }),
      distinct: new Set(values.filter(Boolean)).size,
      parent: header.startsWith('↑.'),
      pattern: values.map((value) => values.indexOf(value)),
    }
  })
}

export function normalize(table: Table, rule: Mapping): Dataset {
  if (!mappingSchema.safeParse(rule).success || !validColumns(rule, table.headers.length))
    throw new Error(
      'Для текста, даты и отправителя выберите разные поля. Проверьте остальные столбцы.',
    )
  const groups = new Map<string, { dialog: Dialog; senders: Set<string>; ids: Set<string> }>()
  let skipped = table.skipped
  for (const row of table.rows) {
    const chatId = rule.chat < 0 ? 'single' : row[rule.chat]?.trim()
    const result = messageSchema.safeParse({
      chatId,
      id:
        rule.id < 0 ? String((groups.get(chatId ?? '')?.ids.size ?? 0) + 1) : row[rule.id]?.trim(),
      senderId: row[rule.sender]?.trim(),
      senderRole: 'unknown',
      text: row[rule.text],
      timestamp: timestamp(row[rule.time] ?? '', table.excel),
    })
    if (!result.success || !result.data.text.trim()) {
      skipped++
      continue
    }
    const message = result.data
    let group = groups.get(message.chatId)
    if (!group) {
      group = {
        dialog: {
          title: rule.chat < 0 ? 'Переписка' : `Диалог ${message.chatId}`,
          participants: [],
          messages: [],
          skipped: 0,
        },
        senders: new Set(),
        ids: new Set(),
      }
      groups.set(message.chatId, group)
    }
    if (group.ids.has(message.id)) {
      skipped++
      continue
    }
    group.ids.add(message.id)
    if (!group.senders.has(message.senderId)) {
      group.senders.add(message.senderId)
      group.dialog.participants.push({ id: message.senderId, name: message.senderId })
    }
    group.dialog.messages.push(message)
  }
  const dialogs = Array.from(groups.values(), ({ dialog }) => {
    dialog.messages.sort((a, b) => a.timestamp - b.timestamp)
    return dialog
  })
  if (!dialogs.length)
    throw new Error(
      'Нет подходящих строк. Проверьте отправителя, текст и дату (ISO, ДД.ММ.ГГГГ или Unix).',
    )
  return { dialogs, skipped }
}

// Проверяем на разных сообщениях и отказываемся от неподходящего автоматического правила.
export function checkMapping(table: Table, rule: Mapping) {
  const rows = sampleRows(table.rows, 20)
  const sample = normalize({ ...table, rows }, rule)
  if (sample.dialogs.reduce((n, d) => n + d.messages.length, 0) < 2)
    throw new Error('Не удалось подтвердить соответствие на двух сообщениях. Укажите поля вручную.')
  const chat = guess(table.headers).chat
  if (
    chat >= 0 &&
    chat !== rule.chat &&
    (sample.dialogs.length === 1 || sample.dialogs.every((d) => d.participants.length === 1))
  ) {
    const groups = new Map<string, Set<string>>()
    for (const row of rows) {
      const key = row[chat]?.trim()
      const author = row[rule.sender]?.trim()
      if (!key || !author) continue
      const authors = groups.get(key) ?? new Set<string>()
      authors.add(author)
      groups.set(key, authors)
    }
    if (groups.size > 1 && [...groups.values()].some((authors) => authors.size === 2))
      throw new Error(
        `Проверьте «Номер диалога». В поле «${table.headers[chat]}» видны общие номера для обеих сторон.`,
      )
  }
  return rule
}
