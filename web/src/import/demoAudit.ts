import type { Decision } from '../../../shared/ai'
import { demo } from './demo'
import { previewTelegram } from './telegram'

const examples = [
  [
    'Доставка на дачу',
    'Доставите за город?',
    'За город не выезжаем.',
    'Тогда не беру, закажу в другом месте.',
    'Магазин не доставляет за город.',
  ],
  [
    'Букет в подарок',
    'Можно привезти вечером?',
    'Только до пяти.',
    'Мне слишком рано. Отмените заказ.',
    'Клиенту нужна вечерняя доставка.',
  ],
]

export function demoSource() {
  return {
    dialogs: [
      previewTelegram(demo),
      ...examples.map(([name, ...lines], i) =>
        previewTelegram({
          ...demo,
          id: 102 + i,
          name,
          messages: demo.messages.map((row, j) => ({ ...row, text: lines[j] })),
        }),
      ),
    ],
    skipped: 0,
  }
}

export function demoDecision(index: number): Decision {
  return index === 0
    ? {
        outcome: 'unknown',
        category: 'Неясно',
        reason: 'Клиент уточнил срок доставки. Исход заказа неизвестен.',
        confidence: 0.91,
        intent: 'Заказать пионы',
        evidence: [3],
      }
    : {
        outcome: 'lost',
        refusal: index === 1 ? 'не беру' : 'Отмените заказ',
        category: 'Доставка',
        reason: examples[index - 1]?.[4] ?? '',
        confidence: 0.96,
        intent: 'Заказать букет с доставкой',
        evidence: [2, 3],
      }
}
