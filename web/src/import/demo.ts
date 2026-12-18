// Синтетический диалог в формате экспорта Telegram.
export const demo = {
  id: 101,
  name: 'Букет с вечерней доставкой',
  messages: [
    {
      id: 1,
      type: 'message',
      from: 'Нина',
      from_id: 'user1',
      date_unixtime: '1760004000',
      text: 'Здравствуйте! Можно заказать букет с доставкой после 19:00?',
    },
    {
      id: 2,
      type: 'message',
      from: 'Цветочная',
      from_id: 'user2',
      date_unixtime: '1760004240',
      text: 'К сожалению, доставляем только до 17:00.',
    },
    {
      id: 3,
      type: 'message',
      from: 'Нина',
      from_id: 'user1',
      date_unixtime: '1760004300',
      text: 'Жаль, тогда закажу в другом месте.',
    },
  ],
}
