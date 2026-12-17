import { type Decision, supported } from '../../../shared/ai'
import type { Finding } from '../analysis/audit'
import { demo } from './demo'
import type { Dialog } from './tables'

type Example = {
  name: string
  client: string
  wait: number
  lines: string[]
  reason: string
  evidence: number[]
} & ({ outcome: 'lost'; category: string; refusal: string } | { outcome: 'won' | 'unknown' })

// Первый диалог совпадает с примером на главной. В остальных реплики чередуются с клиента.
const examples: Example[] = [
  {
    name: 'Доставка на дачу',
    client: 'Илья',
    wait: 12,
    lines: [
      'Доставите за город?',
      'За город не выезжаем.',
      'Тогда не беру, закажу в другом месте.',
      'Поняли, заказ снимаем.',
    ],
    outcome: 'lost',
    category: 'Доставка',
    refusal: 'не беру',
    reason: 'Магазин не доставляет за город.',
    evidence: [2, 3],
  },
  {
    name: 'Букет в подарок',
    client: 'Лидия',
    wait: 5,
    lines: [
      'Можно привезти вечером?',
      'Только до пяти.',
      'Мне слишком рано. Отмените заказ.',
      'Хорошо, отменили.',
    ],
    outcome: 'lost',
    category: 'Доставка',
    refusal: 'Отмените заказ',
    reason: 'Клиенту нужна вечерняя доставка.',
    evidence: [1, 2, 3],
  },
  {
    name: 'Розы на годовщину',
    client: 'Марк',
    wait: 3,
    lines: [
      'Соберёте 15 роз к шести?',
      'Да. Красные или персиковые?',
      'Персиковые, пожалуйста.',
      'С вас 3200 ₽. Отправили ссылку.',
      'Оплатил, буду в шесть.',
      'Деньги пришли, ждём вас!',
    ],
    outcome: 'won',
    reason: 'Магазин подтвердил получение оплаты.',
    evidence: [5, 6],
  },
  {
    name: 'Корзина для юбилея',
    client: 'Ольга',
    wait: 18,
    lines: [
      'Сколько стоит большая корзина с лилиями?',
      'С зеленью и лентой — 8500 ₽.',
      'Слишком дорого, отказываюсь от заказа.',
      'Поняли, спасибо за ответ.',
    ],
    outcome: 'lost',
    category: 'Цена',
    refusal: 'отказываюсь от заказа',
    reason: 'Цена корзины оказалась выше бюджета.',
    evidence: [2, 3],
  },
  {
    name: 'Открытка к букету',
    client: 'Данил',
    wait: 7,
    lines: ['Можно вложить открытку?', 'Да, подпишем от руки.', 'А фото перед отправкой пришлёте?'],
    outcome: 'unknown',
    reason: 'Клиент попросил фотографию. Решение о покупке неизвестно.',
    evidence: [3],
  },
  {
    name: 'Свадебные каллы',
    client: 'Алёна',
    wait: 24,
    lines: [
      'Нужны белые каллы на субботу.',
      'Каллы закончились. Можем предложить эустому.',
      'Нужны именно каллы, тогда не беру.',
      'Понимаю, бронь снимаю.',
    ],
    outcome: 'lost',
    category: 'Наличие',
    refusal: 'тогда не беру',
    reason: 'Каллы закончились, предложенная замена не подошла.',
    evidence: [2, 3],
  },
  {
    name: 'Композиция в офис',
    client: 'Кирилл',
    wait: 9,
    lines: [
      'Можно без сильного запаха?',
      'Предлагаю гортензии и зелень.',
      'Отлично, оплатил по ссылке.',
      'Оплата прошла, курьер будет к обеду.',
    ],
    outcome: 'won',
    reason: 'Оплата прошла, магазин уточнил время доставки.',
    evidence: [3, 4],
  },
  {
    name: 'Срочный самовывоз',
    client: 'Мила',
    wait: 95,
    lines: [
      'Успеете собрать букет за полчаса?',
      'Только увидели. Можем собрать сейчас.',
      'Пока ждала ответ, купила в другом месте. Отмените заказ.',
      'Извините за задержку, отменили.',
    ],
    outcome: 'lost',
    category: 'Скорость ответа',
    refusal: 'Отмените заказ',
    reason: 'За время ожидания клиентка купила цветы в другом магазине.',
    evidence: [1, 2, 3],
  },
  {
    name: 'Оформление зала',
    client: 'Роман',
    wait: 72,
    lines: ['Посчитаете оформление десяти столов?', 'Да, пришлите фото зала и размеры столов.'],
    outcome: 'unknown',
    reason: 'Флорист запросил размеры. Решения по заказу пока нет.',
    evidence: [1, 2],
  },
  {
    name: 'Букет для учителя',
    client: 'Вера',
    wait: 4,
    lines: [
      'Есть что-нибудь до 2000 ₽?',
      'Соберём хризантемы за 1800 ₽.',
      'Беру, деньги перевела.',
      'Платёж получили, букет готов.',
    ],
    outcome: 'won',
    reason: 'Покупательница выбрала букет в пределах бюджета и оплатила его.',
    evidence: [2, 3, 4],
  },
  {
    name: 'Флорист на выезд',
    client: 'Влад',
    wait: 14,
    lines: [
      'Нужен флорист на воскресенье.',
      'Все мастера заняты. Можем в понедельник.',
      'Праздник в воскресенье, от услуги отказываюсь.',
      'Поняли, спасибо.',
    ],
    outcome: 'lost',
    category: 'Расписание',
    refusal: 'от услуги отказываюсь',
    reason: 'На дату праздника нет свободного мастера.',
    evidence: [2, 3],
  },
  {
    name: 'Цветы для съёмки',
    client: 'Полина',
    wait: 16,
    lines: [
      'Хочу полевые цветы для съёмки.',
      'Есть ромашки и васильки.',
      'Можно забронировать до завтра?',
      'Без оплаты держим два часа.',
      'Сколько нужно внести для брони?',
    ],
    outcome: 'unknown',
    reason: 'Условия предоплаты остались неясными.',
    evidence: [4, 5],
  },
  {
    name: 'Подписка на цветы',
    client: 'Яна',
    wait: 11,
    lines: [
      'Есть подписка на месяц?',
      'Четыре букета с доставкой за 9600 ₽.',
      'Дорого для меня, оформлять не буду.',
      'Спасибо, что сообщили.',
    ],
    outcome: 'lost',
    category: 'Цена',
    refusal: 'оформлять не буду',
    reason: 'Клиентка прямо отказалась от подписки из-за цены.',
    evidence: [2, 3],
  },
  {
    name: 'Сухоцветы в вазу',
    client: 'Семён',
    wait: 6,
    lines: [
      'Есть лагурус натурального цвета?',
      'Да, отложить две связки?',
      'Да, оплатил обе.',
      'Видим оплату. Забрать можно до восьми.',
    ],
    outcome: 'won',
    reason: 'Обе связки оплачены.',
    evidence: [3, 4],
  },
  {
    name: 'Букет без упаковки',
    client: 'Инга',
    wait: 8,
    lines: [
      'Можно просто перевязать стебли лентой?',
      'Конечно. Какую ленту подобрать?',
      'Есть оливковая?',
    ],
    outcome: 'unknown',
    reason: 'Цвет ленты ещё не согласован.',
    evidence: [2, 3],
  },
  {
    name: 'Ранункулюсы',
    client: 'Павел',
    wait: 32,
    lines: [
      'Нужны розовые ранункулюсы.',
      'Их нет в наличии, поставка через неделю.',
      'Ждать не могу. Заказ отменяю.',
      'Хорошо, бронь снята.',
    ],
    outcome: 'lost',
    category: 'Наличие',
    refusal: 'Заказ отменяю',
    reason: 'Нужных цветов нет в наличии, срок поставки не подходит.',
    evidence: [2, 3],
  },
  {
    name: 'Тюльпаны для мамы',
    client: 'Соня',
    wait: 2,
    lines: [
      'Хочу жёлтые тюльпаны.',
      'Собрать семь или девять?',
      'Девять, оплату отправила.',
      'Получили, собираем!',
    ],
    outcome: 'won',
    reason: 'Магазин получил оплату за девять тюльпанов.',
    evidence: [3, 4],
  },
  {
    name: 'Украшение витрины',
    client: 'Глеб',
    wait: 83,
    lines: [
      'Вы украшаете витрины к открытию?',
      'Да, делаем гирлянды из живых цветов.',
      'Пришлёте примеры и примерную смету?',
    ],
    outcome: 'unknown',
    reason: 'Клиент ждёт примеры работ и смету.',
    evidence: [3],
  },
  {
    name: 'Орхидея в кашпо',
    client: 'Лада',
    wait: 13,
    lines: [
      'Покажете орхидею с белыми цветами?',
      'Есть с двумя цветоносами.',
      'А кашпо входит в цену?',
      'Да, керамическое.',
      'Подходит, оплатила.',
      'Платёж получен, заказ упакован.',
    ],
    outcome: 'won',
    reason: 'После уточнения комплектации клиентка оплатила заказ.',
    evidence: [4, 5, 6],
  },
]

function demoChats() {
  return [
    { ...demo, type: 'personal_chat' },
    ...examples.map(({ name, client, wait, lines }, i) => {
      const start = new Date(2025, 9, 9 + Math.floor((i + 1) / 3), 9 + ((i + 1) % 3) * 3, i)
      return {
        id: 102 + i,
        type: 'personal_chat',
        name,
        messages: lines.map((text, j) => ({
          id: j + 1,
          type: 'message',
          from: j % 2 ? 'Цветочная' : client,
          from_id: j % 2 ? 'user2' : `client${i + 1}`,
          date_unixtime: start.getTime() / 1000 + (j ? wait + (j - 1) * 3 : 0) * 60,
          text,
        })),
      }
    }),
  ]
}

export function demoFile() {
  const archive = { personal_information: { user_id: 2 }, chats: { list: demoChats() } }
  return new File([JSON.stringify(archive)], 'result.json', { type: 'application/json' })
}

// После смены полей номера диалогов могут измениться. Сверяем все реплики и их роли.
export function demoResults(batch: Finding[], dialogs: Dialog[]) {
  const chats = demoChats()
  const results = new Map<number, Decision>()
  for (const [position, row] of batch.entries()) {
    const messages = dialogs[row.index]?.messages
    if (!messages || messages.length !== row.fragment.length) continue
    const index = chats.findIndex(
      (chat) =>
        chat.messages.length === messages.length &&
        chat.messages.every(
          (message, i) =>
            message.text === messages[i]?.text &&
            row.fragment[i]?.role === (message.from_id === 'user2' ? 'business' : 'client'),
        ),
    )
    if (index < 0) continue
    const decision = demoDecision(index)
    if (supported(decision, row.fragment)) results.set(position, decision)
  }
  return results
}

function demoDecision(index: number): Decision {
  if (index === 0)
    return {
      outcome: 'unknown',
      category: 'Неясно',
      reason: 'Клиент уточнил срок доставки. Исход заказа неизвестен.',
      confidence: 0.91,
      intent: 'Заказать пионы',
      evidence: [3],
    }
  const example = examples[index - 1]
  if (!example) throw new Error('Нет такого диалога в демо.')
  return {
    outcome: example.outcome,
    category:
      example.outcome === 'lost'
        ? example.category
        : example.outcome === 'won'
          ? 'Покупка'
          : 'Неясно',
    refusal: example.outcome === 'lost' ? example.refusal : '',
    reason: example.reason,
    confidence: example.outcome === 'unknown' ? 0.8 : 0.96,
    intent: example.name,
    evidence: example.evidence,
  }
}
